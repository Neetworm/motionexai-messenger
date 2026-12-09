'use client';

import * as React from 'react';
import { AlertCircle, ArrowDown, ArrowRight, Bell, CheckSquare, ChevronRight, Files, Hash, Loader2, LockKeyhole, Megaphone, MessageSquare, Search, ShieldCheck, Sparkles, Users, Video } from 'lucide-react';

const features = [
  { name: 'Team messaging', short: 'Messages', detail: 'Keep conversations moving.', description: 'Direct conversations and organized channels for day-to-day collaboration.', icon: MessageSquare, tone: 'blue', rows: ['Direct conversations', 'Public and private channels', 'Persistent message history'] },
  { name: 'Video meetings', short: 'Meetings', detail: 'Meet and collaborate.', description: 'Bring your team together with audio, video and screen sharing.', icon: Video, tone: 'cyan', rows: ['Instant and scheduled meetings', 'Audio and video controls', 'Participant access'] },
  { name: 'Announcements', short: 'Announcements', detail: 'Keep everyone aligned.', description: 'Publish important updates to eligible employees and track acknowledgements.', icon: Megaphone, tone: 'violet', rows: ['Targeted announcements', 'Scheduled publication', 'Acknowledgement tracking'] },
  { name: 'Task management', short: 'Tasks', detail: 'Track work and progress.', description: 'Assign work, manage deadlines and review completion in your workspace.', icon: CheckSquare, tone: 'teal', rows: ['Employee assignments', 'Due dates and priorities', 'Review and approval'] },
  { name: 'File sharing', short: 'Files', detail: 'Share work securely.', description: 'Manage files and attachments with authenticated, permission-aware access.', icon: Files, tone: 'indigo', rows: ['File library', 'Upload and scan status', 'Authorized downloads'] },
] as const;

export function PremiumLanding({ onSignIn, submitting, error }: { onSignIn: () => void; submitting: boolean; error: string | null }) {
  const [active, setActive] = React.useState(0);
  const feature = features[active];
  const FeatureIcon = feature.icon;
  const signInLabel = submitting ? 'Redirecting…' : 'Sign in';
  return <main className="premium-landing premium-root" id="top">
    <header className="premium-site-header">
      <a className="premium-wordmark" href="#top" aria-label="MotionexAI Messenger home"><span className="premium-brand-mark"><Sparkles aria-hidden="true"/></span><span>MotionexAI <small>Messenger</small></span></a>
      <nav aria-label="Product navigation" className="premium-site-nav"><a href="#features">Features</a><a href="#workspace">Workspace</a><a href="#security">Security</a></nav>
      <button className="premium-site-signin" type="button" disabled={submitting} onClick={onSignIn}>{signInLabel}<ArrowRight size={16} aria-hidden="true"/></button>
    </header>
    <section className="premium-landing-hero" aria-labelledby="landing-title">
      <div className="premium-aurora" aria-hidden="true"/>
      <div className="premium-hero-copy">
        <span className="premium-eyebrow"><Sparkles size={15} aria-hidden="true"/> Enterprise communication platform</span>
        <h1 id="landing-title">Collaborate.<br/>Communicate.<br/><span>Get more done.</span></h1>
        <p>One connected workspace for your organization’s conversations, meetings, announcements, tasks and files.</p>
        <div className="premium-hero-actions"><button type="button" className="premium-cta" disabled={submitting} onClick={onSignIn}>{submitting ? <><Loader2 className="premium-spinner" size={18} aria-hidden="true"/> Redirecting…</> : <>Get started <ArrowRight size={18} aria-hidden="true"/></>}</button><a className="premium-cta premium-cta-secondary" href="#features">Explore features <ArrowDown size={17} aria-hidden="true"/></a></div>
        <p className="premium-auth-note"><ShieldCheck size={16} aria-hidden="true"/> Sign in with your workspace account via Keycloak.</p>
        {error && <div role="alert" className="premium-auth-error"><AlertCircle size={19} aria-hidden="true"/><div><strong>Sign-in problem</strong><p>{error}</p></div></div>}
      </div>
      <div className="premium-product-preview" id="feature-preview" aria-label="Illustrative product interface" aria-live="polite">
        <div className="premium-preview-bar"><span className="premium-preview-dot"/><span>MotionexAI Messenger</span><span className="premium-preview-label">Interface illustration</span></div>
        <div className="premium-preview-layout"><div className="premium-preview-sidebar" aria-hidden="true"><span className="premium-preview-brand"><Sparkles size={19}/> Workspace</span>{features.map((f,i)=><div key={f.short} className={active===i?'premium-preview-nav-active':''}><f.icon size={16}/><span>{f.short}</span></div>)}<div><Users size={16}/><span>Directory</span></div></div>
          <div className="premium-preview-body"><div className="premium-preview-toolbar"><span><Search size={15} aria-hidden="true"/> Workspace search</span><Bell size={17} aria-hidden="true"/></div><div className={`premium-preview-feature premium-tone-${feature.tone}`}><span className="premium-feature-icon"><FeatureIcon aria-hidden="true"/></span><div><span className="premium-mini-label">Connected workspace</span><h2>{feature.name}</h2></div></div><p>{feature.description}</p><div className="premium-preview-rows">{feature.rows.map(row=><div key={row}><span className="premium-preview-row-icon"><ChevronRight size={16} aria-hidden="true"/></span><span>{row}</span></div>)}</div><div className="premium-preview-footer"><LockKeyhole size={14} aria-hidden="true"/> Sign in to access your organization.</div></div>
        </div>
      </div>
    </section>
    <section id="features" className="premium-feature-section" aria-labelledby="feature-heading">
      <div className="premium-section-heading"><span className="premium-mini-label">Explore the platform</span><h2 id="feature-heading">Everything your team needs.</h2><p>Explore the tools available in your organization.</p></div>
      <div className="premium-feature-grid" role="group" aria-label="Product capability illustration">{features.map((f,i)=><button type="button" key={f.short} aria-pressed={i===active} aria-controls="feature-preview" onClick={()=>setActive(i)} className={`premium-feature-tile premium-tone-${f.tone}`}><span className="premium-feature-icon"><f.icon aria-hidden="true"/></span><span><strong>{f.name}</strong><small>{f.detail}</small></span></button>)}</div>
      <div className="premium-feature-detail" aria-live="polite"><div><strong>{feature.name}</strong><p>{feature.description}</p></div><a href="#feature-preview">View interface illustration <ArrowRight size={16} aria-hidden="true"/></a></div>
    </section>
    <section id="workspace" className="premium-benefits" aria-labelledby="workspace-heading"><div className="premium-section-heading"><span className="premium-mini-label">A unified experience</span><h2 id="workspace-heading">Designed for modern teams.</h2><p>Bring communication and work together, while keeping organization boundaries clear.</p></div><div className="premium-benefit-grid"><article><Hash aria-hidden="true"/><h3>Organized conversations</h3><p>Find the channels and colleagues you are authorized to work with.</p></article><article><CheckSquare aria-hidden="true"/><h3>Work with clarity</h3><p>Keep announcements, assignments and shared documents in one workspace.</p></article><article id="security"><ShieldCheck aria-hidden="true"/><h3>Access with confidence</h3><p>Workspace membership, role-based access and Keycloak sign-in support controlled collaboration.</p></article></div></section>
    <footer className="premium-site-footer"><span>MotionexAI Messenger</span><span>Workspace access · OAuth 2.0 Authorization Code + PKCE</span><a href="#top">Back to top ↑</a></footer>
  </main>;
}
