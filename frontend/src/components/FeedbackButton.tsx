import { useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { analyticsAPI } from '../lib/insights-api';
import { useToast } from '../lib/toast';

/** Lightweight feedback: a short message, optional 1-5 rating, tagged with the page it was sent from. */
export default function FeedbackButton({ page }: { page: string }) {
    const { toast } = useToast();
    const [open, setOpen] = useState(false);
    const [message, setMessage] = useState('');
    const [rating, setRating] = useState<number | undefined>();
    const [busy, setBusy] = useState(false);

    const send = async () => {
        setBusy(true);
        try { await analyticsAPI.feedback(page, message.trim(), rating); toast('Thanks, feedback sent.', 'success'); setMessage(''); setRating(undefined); setOpen(false); }
        catch (e) { toast(e instanceof Error ? e.message : 'Could not send feedback', 'error'); }
        setBusy(false);
    };

    return (
        <div style={{ marginBottom: 10 }}>
            {!open ? (
                <button onClick={() => setOpen(true)} className="btn-secondary" style={{ width: '100%', fontSize: '0.78rem' }}><MessageCircle size={13} /> Send feedback</button>
            ) : (
                <form onSubmit={e => { e.preventDefault(); void send(); }} aria-label="Send feedback" style={{ display: 'grid', gap: 6 }}>
                    <label htmlFor="fb-msg" style={{ fontSize: '0.72rem', color: 'var(--color-text-muted)' }}>What worked or didn't?</label>
                    <textarea id="fb-msg" className="input" rows={3} maxLength={1000} value={message} onChange={e => setMessage(e.target.value)} style={{ fontSize: '0.78rem' }} />
                    <div role="group" aria-label="Rating" style={{ display: 'flex', gap: 4 }}>
                        {[1, 2, 3, 4, 5].map(n => (
                            <button key={n} type="button" aria-pressed={rating === n} onClick={() => setRating(rating === n ? undefined : n)} className="btn-secondary" style={{ flex: 1, padding: '4px 0', fontSize: '0.75rem', outline: rating === n ? '2px solid var(--color-primary)' : undefined }}>{n}</button>
                        ))}
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                        <button type="submit" className="btn-primary" disabled={busy || message.trim().length < 3} style={{ flex: 1, fontSize: '0.78rem' }}>Send</button>
                        <button type="button" className="btn-secondary" onClick={() => setOpen(false)} style={{ fontSize: '0.78rem' }}>Cancel</button>
                    </div>
                </form>
            )}
        </div>
    );
}
