import React, { useState, useEffect, useRef } from 'react';
import {
  Send,
  Sparkles,
  Bot,
  User as UserIcon,
  Play,
  Terminal,
  Trash2,
  Database
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { useProject } from '../context/ProjectContext.jsx';
import { api } from '../api.js';
import { ChartVisualizer } from '../components/ChartVisualizer.jsx';

export const ChatbotPage = () => {
  const { activeProject, schema } = useProject();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [selectedDbKey, setSelectedDbKey] = useState('');
  const [availableDatabases, setAvailableDatabases] = useState([]);
  const [queryResults, setQueryResults] = useState({});
  const [executingSql, setExecutingSql] = useState(null);
  const [clearing, setClearing] = useState(false);

  const messagesEndRef = useRef(null);

  const loadChat = (dbKey) => {
    if (!activeProject) return;
    api.getChatHistory(activeProject.id, dbKey)
      .then(res => {
        setMessages(res.messages || []);
        setSelectedDbKey(res.databaseKey);
        setAvailableDatabases(res.availableDatabases || []);
      })
      .catch(console.error);
  };

  useEffect(() => {
    loadChat(selectedDbKey || undefined);
  }, [activeProject?.id, selectedDbKey]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const handleSend = async (textToSend) => {
    const query = textToSend || input;
    if (!query.trim() || !activeProject || loading) return;

    setInput('');
    setLoading(true);

    const optimisticMsg = {
      id: `OPT-${Date.now()}`,
      role: 'user',
      content: query.trim(),
      timestamp: new Date().toISOString()
    };
    setMessages(prev => [...prev, optimisticMsg]);

    const streamId = `STREAM-${Date.now()}`;
    try {
      let started = false;
      const res = await api.sendChatMessageStream(activeProject.id, query.trim(), selectedDbKey, (text) => {
        if (!started) {
          started = true;
          setMessages(prev => [...prev, { id: streamId, role: 'assistant', content: text, provider: 'Writing…', timestamp: new Date().toISOString() }]);
        } else {
          setMessages(prev => prev.map(m => (m.id === streamId ? { ...m, content: m.content + text } : m)));
        }
      });
      setMessages(prev => {
        const without = prev.filter(m => m.id !== streamId);
        return [...without, res.message];
      });
      if (res.availableDatabases) {
        setAvailableDatabases(res.availableDatabases);
      }
    } catch (err) {
      setMessages(prev => prev.filter(m => m.id !== streamId));
      const errorMsg = {
        id: `ERR-${Date.now()}`,
        role: 'assistant',
        content: `### ⚠️ Notice\n\nUnable to complete the request: ${err.message || 'Service temporarily unavailable'}. Please try again.`,
        timestamp: new Date().toISOString()
      };
      setMessages(prev => [...prev, errorMsg]);
    } finally {
      setLoading(false);
    }
  };

  const handleClearHistory = async () => {
    if (!activeProject || clearing) return;
    setClearing(true);
    try {
      await api.clearChatHistory(activeProject.id, selectedDbKey);
      setMessages([]);
      loadChat(selectedDbKey);
    } catch (err) {
      console.error('Failed to clear chat:', err);
    } finally {
      setClearing(false);
    }
  };

  const handleApproveAndExecuteSql = async (msgId, sql) => {
    if (!activeProject) return;
    setExecutingSql(msgId);
    try {
      const res = await api.executeSql(activeProject.id, sql);
      setQueryResults(prev => ({ ...prev, [msgId]: res.result }));
    } catch (err) {
      alert(`Query failed: ${err.message}`);
    } finally {
      setExecutingSql(null);
    }
  };

  const activeDbName =
    schema?.databaseName ||
    activeProject?.connectionConfig?.name ||
    activeProject?.databaseType ||
    'Active Database';

  return (
    <div className="h-full min-h-[480px] flex flex-col bg-slate-50 max-w-5xl mx-auto p-4 select-text">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-3.5 mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-md bg-slate-100 flex items-center justify-center text-slate-700 shrink-0 border border-slate-200">
            <Sparkles className="w-4 h-4 text-slate-800" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                AI Database Copilot
              </h1>
              <span className="text-[11px] text-slate-500">
                &bull; {activeProject?.name || 'Workspace'}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              <span>Database: </span>
              <span className="text-slate-800 font-mono font-medium">{activeDbName}</span>
            </p>
          </div>
        </div>

        {/* Database Switcher & Actions */}
        <div className="flex items-center gap-2">
          {availableDatabases.length > 1 && (
            <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-2.5 py-1 rounded-md text-xs">
              <Database className="w-3.5 h-3.5 text-slate-500" />
              <select
                value={selectedDbKey}
                onChange={e => setSelectedDbKey(e.target.value)}
                className="bg-transparent text-xs text-slate-800 focus:outline-none cursor-pointer pr-1"
                title="Select database chat history"
              >
                {availableDatabases.map(db => (
                  <option key={db.key} value={db.key} className="bg-white text-slate-800">
                    {db.name} ({db.messageCount} msgs){db.isActive ? ' [Active]' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          {messages.length > 0 && (
            <button
              onClick={handleClearHistory}
              disabled={clearing}
              className="px-2.5 py-1 rounded-md bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 hover:border-rose-200 text-xs transition-colors flex items-center gap-1 cursor-pointer"
              title="Clear chat history"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline text-[11px]">Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto space-y-3.5 pr-2">
        {messages.length === 0 ? (
          <div className="p-8 text-center space-y-3 max-w-md mx-auto my-auto bg-white border border-slate-200 rounded-lg shadow-xs">
            <div className="w-10 h-10 rounded-md bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center mx-auto">
              <Bot className="w-5 h-5 text-slate-700" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                AI Database Copilot &bull; {activeDbName}
              </h3>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                Ask architectural questions, request schema explanations, or generate read-only {activeProject?.databaseType === 'mongodb' ? 'JSON queries' : 'SQL queries'} directly against <strong>{activeDbName}</strong>.
              </p>
            </div>
          </div>
        ) : (
          messages.map(msg => (
            <div
              key={msg.id}
              className={`flex gap-3 text-xs leading-relaxed ${
                msg.role === 'user' ? 'justify-end' : 'justify-start'
              }`}
            >
              {msg.role === 'assistant' && (
                <div className="w-7 h-7 rounded-md bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[85%] rounded-lg p-4 space-y-3 ${
                  msg.role === 'user'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white border border-slate-200 text-slate-800 shadow-xs'
                }`}
              >
                <div className="prose prose-xs max-w-none text-inherit">
                  <ReactMarkdown>{msg.content}</ReactMarkdown>
                </div>

                {msg.sqlGenerated && (
                  <div className="mt-3 p-3.5 rounded-md bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-900 flex items-center gap-1.5 font-mono">
                        <Terminal className="w-3.5 h-3.5" />
                        {activeProject?.databaseType === 'mongodb' ? 'Generated Read-Only MongoDB Query (JSON)' : 'Generated Read-Only SQL'}
                      </span>
                      <span className="text-[10px] text-amber-700 font-semibold bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">Approval Required</span>
                    </div>

                    <pre className="p-2.5 rounded bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
                      {msg.sqlGenerated.query}
                    </pre>

                    <p className="text-[11px] text-slate-600">{msg.sqlGenerated.explanation}</p>

                    <div className="pt-1 flex justify-end">
                      <button
                        onClick={() => handleApproveAndExecuteSql(msg.id, msg.sqlGenerated.query)}
                        disabled={executingSql === msg.id}
                        className="px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        <span>{executingSql === msg.id ? 'Running Query...' : 'Approve & Execute Query'}</span>
                      </button>
                    </div>

                    {queryResults[msg.id] && (
                      <div className="mt-3 pt-3 border-t border-slate-200">
                        <ChartVisualizer queryResult={queryResults[msg.id]} />
                      </div>
                    )}
                  </div>
                )}
              </div>

              {msg.role === 'user' && (
                <div className="w-7 h-7 rounded-md bg-slate-200 text-slate-700 flex items-center justify-center shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}

        {loading && !messages.some(m => String(m.id).startsWith('STREAM-')) && (
          <div className="flex gap-3 text-xs justify-start">
            <div className="w-7 h-7 rounded-md bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="p-3 rounded-md bg-white border border-slate-200 text-slate-600 flex items-center gap-2 shadow-xs">
              <span className="w-1.5 h-1.5 rounded-full bg-slate-900 animate-pulse"></span>
              <span>Analyzing schema and querying local Ollama engine...</span>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <div className="pt-3 shrink-0">
        <form
          onSubmit={e => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2 bg-white p-2 rounded-lg border border-slate-200 shadow-xs"
        >
          <input
            type="text"
            value={input}
            onChange={e => setInput(e.target.value)}
            placeholder={`Ask a question or request a ${activeProject?.databaseType === 'mongodb' ? 'JSON query' : 'SQL query'} for ${activeDbName}...`}
            className="flex-1 px-2.5 py-1 text-xs text-slate-900 focus:outline-none placeholder:text-slate-400"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="p-2 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white transition-colors cursor-pointer"
            title="Send Message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};

export default ChatbotPage;
