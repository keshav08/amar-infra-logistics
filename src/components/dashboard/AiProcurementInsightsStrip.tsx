'use client';

import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  TrendingDown,
  AlertTriangle,
  Clock,
  ArrowRight,
  RefreshCw,
  MessageSquare,
  X,
  Send,
  Bot,
  Zap,
} from 'lucide-react';
import { ActiveTab } from '../layout/BottomNav';
import { apiFetch } from '@/lib/api-client';

interface Insight {
  id: string;
  category: 'rates' | 'sla' | 'fuel' | 'payments' | 'budget';
  severity: 'alert' | 'warning' | 'opportunity' | 'info';
  title: string;
  description: string;
  metric: string;
  source: string;
  targetTab?: ActiveTab;
}

interface AiProcurementInsightsStripProps {
  selectedSiteId: string;
  onNavigateTab: (tab: ActiveTab) => void;
}

export function AiProcurementInsightsStrip({
  selectedSiteId,
  onNavigateTab,
}: AiProcurementInsightsStripProps) {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [isCopilotOpen, setIsCopilotOpen] = useState<boolean>(false);
  const [queryText, setQueryText] = useState<string>('');
  const [isQuerying, setIsQuerying] = useState<boolean>(false);
  const [copilotHistory, setCopilotHistory] = useState<
    Array<{ role: 'user' | 'assistant'; text: string; source?: string }>
  >([
    {
      role: 'assistant',
      text: 'Hello Director. I am your Neon AI Executive Copilot. Ask me anything about material rates, pending requisitions, diesel burn rates, or budget allocations across Amar Infra sites.',
    },
  ]);

  const fetchInsights = async () => {
    setIsLoading(true);
    try {
      const res = await apiFetch(`/api/neon/ai-insights?siteId=${selectedSiteId}`);
      if (res.ok) {
        const data = await res.json();
        if (data.insights) {
          setInsights(data.insights);
        }
      }
    } catch (e) {
      console.error('Failed to fetch AI insights', e);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchInsights();
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSiteId]);

  const handleAskCopilot = async (questionToAsk?: string) => {
    const q = questionToAsk || queryText;
    if (!q.trim()) return;

    setCopilotHistory((prev) => [...prev, { role: 'user', text: q }]);
    if (!questionToAsk) setQueryText('');
    setIsQuerying(true);

    try {
      const res = await apiFetch('/api/neon/ai-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, siteId: selectedSiteId }),
      });

      if (res.ok) {
        const data = await res.json();
        setCopilotHistory((prev) => [
          ...prev,
          {
            role: 'assistant',
            text: data.answer,
            source: data.source,
          },
        ]);
      } else {
        setCopilotHistory((prev) => [
          ...prev,
          {
            role: 'assistant',
            text: 'Unable to retrieve insights at this moment. Please check network connection or retry.',
          },
        ]);
      }
    } catch {
      setCopilotHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: 'Error processing inquiry. Please try again.',
        },
      ]);
    } finally {
      setIsQuerying(false);
    }
  };

  const filteredInsights = insights.filter((ins) => {
    if (activeCategory === 'all') return true;
    return ins.category === activeCategory;
  });

  const getSeverityStyle = (severity: Insight['severity']) => {
    switch (severity) {
      case 'alert':
        return {
          cardBg: 'bg-rose-500/10 dark:bg-rose-950/30 border-rose-500/30 dark:border-rose-800/50',
          metricBg: 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/30',
          icon: <AlertTriangle className="w-4 h-4 text-rose-500" />,
        };
      case 'warning':
        return {
          cardBg: 'bg-amber-500/10 dark:bg-amber-950/30 border-amber-500/30 dark:border-amber-800/50',
          metricBg: 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border-amber-500/30',
          icon: <Clock className="w-4 h-4 text-amber-500" />,
        };
      case 'opportunity':
        return {
          cardBg: 'bg-emerald-500/10 dark:bg-emerald-950/30 border-emerald-500/30 dark:border-emerald-800/50',
          metricBg: 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border-emerald-500/30',
          icon: <TrendingDown className="w-4 h-4 text-emerald-500" />,
        };
      case 'info':
      default:
        return {
          cardBg: 'bg-blue-500/10 dark:bg-blue-950/30 border-blue-500/30 dark:border-blue-800/50',
          metricBg: 'bg-blue-500/20 text-blue-600 dark:text-blue-400 border-blue-500/30',
          icon: <Sparkles className="w-4 h-4 text-blue-500" />,
        };
    }
  };

  return (
    <div className="space-y-3">
      {/* Top Banner Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-amber-500/10 via-purple-500/10 to-blue-500/10 border border-amber-500/30 dark:border-amber-500/20 rounded-2xl p-3 sm:px-4 sm:py-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500 shadow-sm shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-sm font-extrabold tracking-wide text-slate-900 dark:text-white flex items-center gap-1.5">
                <span>Executive AI Copilot</span>
                <span className="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/40">
                  Neon AI Gateway
                </span>
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse hidden sm:inline-block" />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
              Real-time procurement anomaly detection, rate benchmarks &amp; SLA escalations
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 ml-auto">
          <button
            onClick={() => setIsCopilotOpen(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black transition-all shadow active:scale-95 min-h-[36px]"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ask Copilot</span>
          </button>

          <button
            onClick={fetchInsights}
            disabled={isLoading}
            className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 text-slate-600 dark:text-slate-300 transition-all active:scale-95 disabled:opacity-50 min-h-[36px]"
            title="Refresh AI Insights"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none text-xs">
        {[
          { key: 'all', label: 'All Insights' },
          { key: 'rates', label: 'Rate Benchmarks' },
          { key: 'sla', label: 'SLA Escalations' },
          { key: 'fuel', label: 'Fuel Anomaly' },
          { key: 'payments', label: 'Payment Match' },
          { key: 'budget', label: 'Budget Utilization' },
        ].map((cat) => (
          <button
            key={cat.key}
            onClick={() => setActiveCategory(cat.key)}
            className={`px-3 py-1 rounded-full font-bold whitespace-nowrap transition-all border ${
              activeCategory === cat.key
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-sm'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Insights Cards Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-slate-100 dark:bg-slate-900 animate-pulse border border-slate-200 dark:border-slate-800"
            />
          ))}
        </div>
      ) : filteredInsights.length === 0 ? (
        <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          No critical anomalies detected for current filter. All procurement parameters operating within threshold.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredInsights.map((ins) => {
            const style = getSeverityStyle(ins.severity);
            return (
              <div
                key={ins.id}
                className={`p-3.5 sm:p-4 rounded-2xl border transition-all flex flex-col justify-between gap-2.5 ${style.cardBg}`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {style.icon}
                      <h4 className="font-bold text-xs sm:text-sm text-slate-900 dark:text-slate-100 truncate">
                        {ins.title}
                      </h4>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-mono text-[10px] font-extrabold border shrink-0 ${style.metricBg}`}
                    >
                      {ins.metric}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {ins.description}
                  </p>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-200/40 dark:border-slate-800/60 text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400 font-medium truncate">
                    Scope: <strong className="text-slate-700 dark:text-slate-300">{ins.source}</strong>
                  </span>

                  {ins.targetTab && (
                    <button
                      onClick={() => onNavigateTab(ins.targetTab!)}
                      className="flex items-center gap-1 font-bold text-amber-600 dark:text-amber-400 hover:underline active:scale-95"
                    >
                      <span>Take Action</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ask Copilot Interactive Drawer / Modal */}
      {isCopilotOpen && (
        <div className="fixed inset-0 z-60 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-end sm:justify-center p-0 sm:p-4 animate-in fade-in duration-200">
          <div className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col max-h-[85vh] h-[650px] text-slate-900 dark:text-slate-100 overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500">
                  <Bot className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-1.5">
                    <span>Executive AI Copilot</span>
                    <span className="text-[10px] font-mono font-bold bg-amber-500/20 text-amber-500 px-1.5 py-0.5 rounded">
                      Live
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Direct access to procurement telemetry &amp; live database context
                  </p>
                </div>
              </div>

              <button
                onClick={() => setIsCopilotOpen(false)}
                className="p-1.5 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Quick Prompt Suggestions */}
            <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-100/50 dark:bg-slate-900/50 flex items-center gap-1.5 overflow-x-auto scrollbar-none text-[11px] shrink-0">
              <span className="text-slate-400 font-bold shrink-0">Quick Ask:</span>
              {[
                'Which site has the highest diesel burn?',
                'Compare TMT steel rates across vendors',
                'What approvals are overdue?',
                'Summarize budget headroom across sites',
              ].map((suggestion, idx) => (
                <button
                  key={idx}
                  onClick={() => handleAskCopilot(suggestion)}
                  disabled={isQuerying}
                  className="px-2.5 py-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-amber-500/50 text-slate-700 dark:text-slate-300 whitespace-nowrap active:scale-95 transition-all"
                >
                  {suggestion}
                </button>
              ))}
            </div>

            {/* Message Thread History */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 text-xs sm:text-sm">
              {copilotHistory.map((msg, index) => (
                <div
                  key={index}
                  className={`flex gap-2.5 ${
                    msg.role === 'user' ? 'justify-end' : 'justify-start'
                  }`}
                >
                  {msg.role === 'assistant' && (
                    <div className="w-7 h-7 rounded-lg bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-500 shrink-0 mt-0.5">
                      <Zap className="w-3.5 h-3.5" />
                    </div>
                  )}

                  <div
                    className={`max-w-[85%] rounded-2xl p-3 sm:p-3.5 space-y-1 ${
                      msg.role === 'user'
                        ? 'bg-amber-500 text-slate-950 font-medium rounded-tr-none shadow-sm'
                        : 'bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-tl-none leading-relaxed'
                    }`}
                  >
                    <p className="whitespace-pre-line">{msg.text}</p>
                    {msg.source && (
                      <span className="block text-[10px] text-slate-400 font-mono pt-1">
                        Source: {msg.source}
                      </span>
                    )}
                  </div>
                </div>
              ))}

              {isQuerying && (
                <div className="flex items-center gap-2 text-xs text-amber-500 italic p-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Synthesizing procurement database telemetry...</span>
                </div>
              )}
            </div>

            {/* Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleAskCopilot();
              }}
              className="p-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Ask about materials, rates, machines, or approvals..."
                className="flex-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs sm:text-sm text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={!queryText.trim() || isQuerying}
                className="p-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 transition-all active:scale-95 shrink-0"
                title="Send Inquiry"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

