import React, { useState } from 'react';
import { Mail, ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { submitContactMessage } from '../../ama';

export const ContactSection: React.FC = () => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatus('sending');
    try {
      await submitContactMessage(name, email, message);
      setName('');
      setEmail('');
      setMessage('');
      setStatus('sent');
    } catch (err) {
      console.error('Contact form failed:', err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-xl">
      <div className="mb-8 md:mb-12 border-b border-zinc-800 pb-4">
        <h2 className="text-2xl font-light text-white">Contact</h2>
      </div>
      
      <p className="text-zinc-400 mb-8 font-light leading-relaxed">
        If something here is relevant to a role you're hiring for, or you just want to talk systems,
        Rust, or competitive programming, my inbox is open.
      </p>

      {status === 'sent' ? (
        <div className="border border-signal/30 bg-signal/5 rounded-sm p-6 flex items-start gap-3">
          <CheckCircle2 size={20} className="text-signal shrink-0 mt-0.5" />
          <div>
            <p className="text-zinc-200 font-medium mb-1">Message sent.</p>
            <p className="text-zinc-400 text-sm font-light">Thanks for reaching out, I'll reply to your email soon.</p>
            <button onClick={() => setStatus('idle')} className="mt-4 font-mono text-xs text-signal hover:text-white transition-colors">
              Send another →
            </button>
          </div>
        </div>
      ) : (
      <form className="space-y-6" onSubmit={handleSubmit}>
        <div className="space-y-4">
          <div>
            <label htmlFor="name" className="block text-xs font-mono text-zinc-500 mb-2 uppercase tracking-wider">Name</label>
            <input 
              type="text" 
              id="name" 
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-void-surface border border-void-border rounded-sm px-4 py-3 text-zinc-300 focus:outline-none focus:border-signal/50 focus:ring-1 focus:ring-signal/50 transition-all font-light"
              placeholder="Your name"
            />
          </div>
          <div>
            <label htmlFor="email" className="block text-xs font-mono text-zinc-500 mb-2 uppercase tracking-wider">Email</label>
            <input 
              type="email" 
              id="email" 
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-void-surface border border-void-border rounded-sm px-4 py-3 text-zinc-300 focus:outline-none focus:border-signal/50 focus:ring-1 focus:ring-signal/50 transition-all font-light"
              placeholder="john@example.com"
            />
          </div>
          <div>
            <label htmlFor="message" className="block text-xs font-mono text-zinc-500 mb-2 uppercase tracking-wider">Message</label>
            <textarea 
              id="message" 
              rows={4}
              required
              maxLength={5000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full bg-void-surface border border-void-border rounded-sm px-4 py-3 text-zinc-300 focus:outline-none focus:border-signal/50 focus:ring-1 focus:ring-signal/50 transition-all font-light resize-none"
              placeholder="How can I help you?"
            ></textarea>
          </div>
        </div>

        {status === 'error' && (
          <p className="text-sm text-red-400">
            Couldn't send that. Please try again, or email me directly below.
          </p>
        )}

        <button 
          type="submit"
          disabled={status === 'sending'}
          className="group flex items-center justify-center gap-2 w-full sm:w-auto bg-zinc-100 text-void px-8 py-3 rounded-sm font-medium hover:bg-white disabled:opacity-60 transition-colors"
        >
          <span>{status === 'sending' ? 'Sending…' : 'Send Message'}</span>
          {status === 'sending'
            ? <Loader2 size={16} className="animate-spin" />
            : <ArrowRight size={16} className="group-hover:translate-x-1 transition-transform" />}
        </button>
      </form>
      )}
      
      <div className="mt-12 pt-8 border-t border-zinc-800/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex flex-col">
           <span className="text-xs font-mono text-zinc-500 uppercase tracking-wider mb-1">Direct Email</span>
           <a href="mailto:fahmidinsefa@gmail.com" className="text-zinc-300 hover:text-signal transition-colors flex items-center gap-2">
             <Mail size={14} /> fahmidinsefa@gmail.com
           </a>
        </div>
      </div>
    </div>
  );
};
