import { useParams, Link } from 'react-router-dom';
import { ALL_JOBS } from '../lib/jobData';
import { MapPin, Clock, ChevronRight, AlertCircle } from 'lucide-react';

export default function JobDetail() {
    const { id } = useParams();
    const job = ALL_JOBS.find(j => j.id === id);

    if (!job) {
        return <div style={{ maxWidth: 900, margin: '0 auto' }}>Record not found. <Link to="/jobs">Back to jobs</Link></div>;
    }

    return (
        <div style={{ maxWidth: 900, margin: '0 auto' }}>
            {/* Breadcrumb */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 24, fontSize: '0.8rem', color: 'var(--color-text-muted)' }}>
                <Link to="/jobs" style={{ color: '#6366f1', textDecoration: 'none' }}>Jobs</Link>
                <ChevronRight size={12} />
                <span>{job.company}</span>
                <ChevronRight size={12} />
                <span style={{ color: 'var(--color-text-primary)' }}>{job.role}</span>
            </div>

            {/* Header card */}
            <div className="card" style={{ padding: '28px 32px', marginBottom: 20 }}>
                <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
                        <div style={{
                            width: 64, height: 64, borderRadius: 14,
                            background: job.companyColor + '22', border: `1px solid ${job.companyColor}44`,
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontWeight: 900, color: job.companyColor, fontSize: '1.6rem', flexShrink: 0
                        }}>
                            {job.companyLogo}
                        </div>
                        <div>
                            <h1 style={{ fontSize: '1.6rem', fontWeight: 800, marginBottom: 4 }}>{job.role}</h1>
                            <div style={{ fontSize: '1rem', color: 'var(--color-text-secondary)', fontWeight: 500, marginBottom: 8 }}>{job.company}</div>
                            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                    <MapPin size={13} /> {job.location}
                                </span>
                                <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.82rem', color: 'var(--color-text-muted)' }}>
                                    <Clock size={13} /> {job.type}
                                </span>
                                <span style={{ fontSize: '0.82rem', color: '#10b981', fontWeight: 600 }}>💰 {job.type === 'Internship' && job.stipend !== 'Not Disclosed' ? job.stipend : job.ctc}</span>
                                {job.remote && <span style={{ padding: '2px 8px', background: 'rgba(34,211,238,0.1)', color: '#22d3ee', borderRadius: 4, fontSize: '0.72rem', fontWeight: 600, border: '1px solid rgba(34,211,238,0.2)' }}>Remote</span>}
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="card" style={{ padding: 24, marginBottom: 20 }}>
                <h2 style={{ fontWeight: 700, fontSize: '1rem', marginBottom: 16 }}>Record details</h2>
                <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, margin: 0 }}>
                    {[
                        ['Minimum CGPA', job.minCgpa > 0 ? String(job.minCgpa) : 'Not specified'],
                        ['Stipend', job.stipend],
                        ['CTC', job.ctc],
                        ['Duration', job.duration === '-' ? 'Not specified' : job.duration],
                        ['Recorded on', job.postedDate],
                        ['Batch', job.batch],
                    ].map(([k, v]) => (
                        <div key={k}>
                            <dt style={{ fontSize: '0.7rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{k}</dt>
                            <dd style={{ margin: '4px 0 0', fontWeight: 600 }}>{v}</dd>
                        </div>
                    ))}
                </dl>
            </div>

            <div className="card" style={{ padding: 20, display: 'flex', gap: 10, alignItems: 'flex-start', color: 'var(--color-text-secondary)', fontSize: '0.85rem' }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                    This entry comes from the {job.source} placement sheet. It does not include required skills, applicant numbers, deadlines or an application link,
                    so HireMap does not show a match score, an ATS score or odds for it. Live listings with verified requirements and original links will appear in
                    Opportunity Radar once job sources are connected.
                </div>
            </div>
        </div>
    );
}
