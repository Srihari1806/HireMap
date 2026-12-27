import { Router } from 'express';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { prisma } from '../utils/database.js';
import { authenticate, type AuthRequest } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();

// ── Firebase ID token verification (Google's public x509 certs, RS256) ──
const CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certCache: { certs: Record<string, string>; expires: number } | null = null;

async function firebaseCerts(): Promise<Record<string, string>> {
  if (certCache && certCache.expires > Date.now()) return certCache.certs;
  const res = await fetch(CERTS_URL);
  if (!res.ok) throw new AppError('Could not fetch Firebase signing keys', 503);
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '')?.[1] ?? 3600);
  certCache = { certs: (await res.json()) as Record<string, string>, expires: Date.now() + maxAge * 1000 };
  return certCache.certs;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string; name?: string }> {
  const projectId = process.env.FIREBASE_PROJECT_ID || 'hiremap-5b45c';
  const kid = (jwt.decode(idToken, { complete: true })?.header as { kid?: string } | undefined)?.kid;
  const cert = kid && (await firebaseCerts())[kid];
  if (!cert) throw new AppError('Invalid Firebase token', 401);
  try {
    const p = jwt.verify(idToken, cert, {
      algorithms: ['RS256'], audience: projectId, issuer: `https://securetoken.google.com/${projectId}`,
    }) as jwt.JwtPayload & { email?: string; name?: string };
    if (!p.sub || !p.email) throw new Error('missing claims');
    return { uid: p.sub, email: p.email, name: p.name };
  } catch {
    throw new AppError('Invalid Firebase token', 401);
  }
}

// POST /api/auth/register  { idToken, name? } — also used for login; creates the user on first sign-in
async function exchange(req: Request, res: Response, next: (e?: unknown) => void) {
  try {
    const { idToken, name } = req.body as { idToken?: string; name?: string };
    if (!idToken) throw new AppError('idToken is required', 400);
    const fb = await verifyFirebaseIdToken(idToken);

    let user = await prisma.user.findUnique({ where: { firebaseUid: fb.uid } });
    const isNew = !user;
    if (!user) {
      user = await prisma.user.create({
        data: { firebaseUid: fb.uid, email: fb.email, name: (name || fb.name || fb.email.split('@')[0]).slice(0, 100) },
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) throw new AppError('Server misconfiguration', 500);
    const token = jwt.sign({ userId: user.id }, secret, { expiresIn: '7d' });
    res.status(isNew ? 201 : 200).json({ token, user, isNew });
  } catch (err) {
    next(err);
  }
}
router.post('/register', exchange);
router.post('/login', exchange);

// GET /api/auth/me
router.get('/me', authenticate, async (req: AuthRequest, res: Response, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw new AppError('User not found', 404);
    res.json(user);
  } catch (err) {
    next(err);
  }
});

// PATCH /api/auth/profile
router.patch('/profile', authenticate, async (req: AuthRequest, res: Response, next) => {
  try {
    const {
      college, branch, cgpa, graduationYear, location, bio,
      github, leetcode, skills, targetRoles, preferredLocs,
      jobFocus, weeklyHours,
    } = req.body as Record<string, unknown>;

    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: {
        college: college as string | undefined,
        branch: branch as string | undefined,
        cgpa: cgpa as number | undefined,
        graduationYear: graduationYear as number | undefined,
        location: location as string | undefined,
        bio: bio as string | undefined,
        github: github as string | undefined,
        leetcode: leetcode as string | undefined,
        skills: skills as string[] | undefined,
        targetRoles: targetRoles as string[] | undefined,
        preferredLocs: preferredLocs as string[] | undefined,
        jobFocus: jobFocus as string | undefined,
        weeklyHours: weeklyHours as number | undefined,
      },
    });

    res.json(user);
  } catch (err) {
    next(err);
  }
});

export default router;
