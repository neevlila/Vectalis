import React, { useState } from 'react';
import { Send, Sparkles } from 'lucide-react';
import { VectalisMark } from '@/components/brand/VectalisLogo';
import { AIThinkingIndicator } from '@/components/loading';
import { Badge, Button } from '@/components/ui/Primitives';
import type { AIMessageRecord } from '@/types/api';

const QUICK_PROMPTS = [
  'What is my total revenue?',
  'Which category performs best?',
  'Change the first chart to a bar chart',
  'Add a KPI for average profit',
];

export function AIAnalystPanel({
  messages,
  loading,
  aiMode,
  error,
  onRetry,
  onSend,
}: {
  messages: AIMessageRecord[];
  loading: boolean;
  aiMode: string;
  error?: string | null;
  onRetry?: () => void;
  onSend: (question: string) => Promise<void>;
}) {
  const [input, setInput] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;
    setInput('');
    await onSend(trimmed);
  };

  return (
    <div className="liquid-glass flex min-h-[380px] max-h-[80dvh] flex-col overflow-hidden rounded-xl sm:min-h-[480px] xl:h-[calc(100dvh-7rem)] xl:max-h-[760px]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--glass-border)] px-3.5 py-3 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <VectalisMark className="h-8 w-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-sm font-semibold leading-snug">VECTALIS Analyst</h2>
            <p className="break-words text-[11px] leading-snug text-[var(--text-muted)]">
              Grounded Q&amp;A &amp; conversational edits
            </p>
          </div>
        </div>
        <Badge tone="ai" className="shrink-0">
          <Sparkles className="h-3 w-3" />
          {aiMode === 'gemini'
            ? 'Gemini'
            : aiMode === 'nvidia_bolt'
              ? 'Nemotron Bolt'
              : 'Deterministic'}
        </Badge>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {messages.length === 0 && (
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-xs text-[var(--text-secondary)]">
            <p className="font-medium text-[var(--text-primary)]">
              Ask questions about computed metrics or instruct VECTALIS to update this dashboard.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void onSend(q)}
                  disabled={loading}
                  className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-left text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[92%] break-words whitespace-pre-line rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)]'
              }`}
            >
              {msg.content}
            </div>
            {msg.role === 'assistant' && Boolean(msg.metadata?.dashboard_updated) && (
              <span className="mt-1 text-[11px] font-medium text-[var(--status-positive)]">
                Dashboard specification updated
              </span>
            )}
          </div>
        ))}

        {(loading || error) && (
          <AIThinkingIndicator
            loading={loading}
            stageText="Inspecting dataset metrics and generating grounded response..."
            error={error}
            onRetry={onRetry}
          />
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-[var(--glass-border)] p-3">
        <div className="flex items-center gap-2">
          <label htmlFor="ai-analyst-input" className="sr-only">
            Ask AI Analyst
          </label>
          <input
            id="ai-analyst-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask a question or edit a chart..."
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-base text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none sm:text-sm"
          />
          <Button
            type="submit"
            size="sm"
            className="min-h-[40px] min-w-[40px] shrink-0"
            disabled={loading || !input.trim()}
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </form>
    </div>
  );
}
