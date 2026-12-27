// Per-user profile data store backed by localStorage.

export interface Project {
    id: string;
    name: string;
    desc: string;
    skills: string[];
    link: string;
    stars: number;
}

export interface UserProfile {
    // Basic Info
    name: string;
    username: string;
    college: string;
    branch: string;
    cgpa: string;
    graduationYear: string;
    location: string;
    bio: string;
    // Coding Profiles
    github: string;
    leetcode: string;
    codeforces: string;
    hackerrank: string;
    // Skills
    skills: string[];
    // Career Intent
    targetRole: string;
    preferredLocation: string;
    jobFocus: string;
    weeklyHours: string;
    openToRelocate: boolean;
    // Projects
    projects: Project[];
    // Stats (auto-synced simulation)
    readinessScore: number;
    streak: number;
    badges: string[];
    leetcodeSolved: number;
    contestRating: number;
    githubCommits: number;
    publicRepos: number;
    // Meta
    onboardingComplete: boolean;
    createdAt: string;
}



export const DEFAULT_PROFILE: UserProfile = {
    name: '',
    username: '',
    college: '',
    branch: '',
    cgpa: '',
    graduationYear: '',
    location: '',
    bio: '',
    github: '',
    leetcode: '',
    codeforces: '',
    hackerrank: '',
    skills: [],
    targetRole: '',
    preferredLocation: '',
    jobFocus: 'Full Time',
    weeklyHours: '10',
    openToRelocate: true,
    projects: [],
    readinessScore: 40,
    streak: 0,
    badges: [],
    leetcodeSolved: 0,
    contestRating: 0,
    githubCommits: 0,
    publicRepos: 0,
    onboardingComplete: false,
    createdAt: new Date().toISOString(),
};

import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export async function getProfile(userId: string): Promise<UserProfile> {
    try {
        const docRef = doc(db, 'profiles', userId);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            return { ...DEFAULT_PROFILE, ...(docSnap.data() as Partial<UserProfile>) };
        }
    } catch (e) {
        console.error("Firebase getProfile error:", e);
    }
    return { ...DEFAULT_PROFILE };
}

export async function saveProfile(userId: string, profile: Partial<UserProfile>): Promise<UserProfile> {
    try {
        const docRef = doc(db, 'profiles', userId);
        const docSnap = await getDoc(docRef);
        const existing = docSnap.exists() ? docSnap.data() : { ...DEFAULT_PROFILE };
        const updated = { ...existing, ...profile };
        await setDoc(docRef, updated);
        return updated as UserProfile;
    } catch (e) {
        console.error("Firebase saveProfile error:", e);
        return { ...DEFAULT_PROFILE, ...profile } as UserProfile;
    }
}

export async function hasProfile(userId: string): Promise<boolean> {
    try {
        const docRef = doc(db, 'profiles', userId);
        const docSnap = await getDoc(docRef);
        return docSnap.exists() && !!docSnap.data().onboardingComplete;
    } catch (e) {
        return false;
    }
}

// Simulate a readiness score based on filled data
export function calcReadiness(p: UserProfile): number {
    let score = 20;
    if (p.github) score += 10;
    if (p.leetcode) score += 10;
    if (p.leetcodeSolved >= 50) score += 10;
    if (p.leetcodeSolved >= 100) score += 10;
    if (p.skills.length >= 3) score += 8;
    if (p.skills.length >= 6) score += 7;
    if (p.projects.length >= 1) score += 10;
    if (p.projects.length >= 2) score += 5;
    if (p.cgpa && parseFloat(p.cgpa) >= 7) score += 5;
    if (p.bio && p.bio.length > 20) score += 5;
    return Math.min(score, 100);
}
