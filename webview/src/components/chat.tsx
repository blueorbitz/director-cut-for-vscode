// T9.3 Chat tab: thread, streaming, run rows, send box, Stop, model chip.
import { useEffect, useRef, useState } from 'react';
import type { ChatEntryView, ViewToHost } from '../../../src/shared/protocol';
import { Btn, Icon } from './common';

export interface ChatViewProps {
  entries: ChatEntryView[];
  streaming?: string | undefined;
  model?: string | undefined;
  post: (m: ViewToHost) => void;
}

const WHO: Record<ChatEntryView['kind'], string> = { user: 'You', assistant: "Director's Cut", run: 'Crew run', note: 'Note' };

export function ChatView({ entries, streaming, model, post }: ChatViewProps) {
  const [text, setText] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [entries.length, streaming, entries[entries.length - 1]?.text]);

  const send = () => {
    const t = text.trim();
    if (!t || streaming) return;
    post({ t: 'chatSend', text: t });
    setText('');
  };

  return (
    <section className="view chat" aria-labelledby="view-title">
      <div className="chat-head">
        <h2 id="view-title">Chat</h2>
        <button type="button" className="model-chip" onClick={() => post({ t: 'pickModel' })} title="Choose the model for this chat">
          <Icon name="hubot" />
          <span>{model ?? 'Pick a model'}</span>
          <Icon name="chevron-down" />
          <span className="sr-only">Change model</span>
        </button>
      </div>
      <div className="chat-log" role="log" aria-label="Conversation" aria-live="off" tabIndex={0}>
        {entries.length === 0 ? <p className="hint">Ask the crew about this job. It answers from the job's current state.</p> : null}
        {entries.map((e) => (
          <ChatRow key={e.id} entry={e} streaming={streaming === e.id} />
        ))}
        <div ref={endRef} />
      </div>
      <div className="chat-send">
        <label className="sr-only" htmlFor="chat-input">
          Message to the crew
        </label>
        <textarea
          id="chat-input"
          rows={2}
          value={text}
          placeholder="Ask the crew... (Enter sends, Shift+Enter adds a line)"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="chat-buttons">
          {streaming ? (
            <Btn variant="secondary" icon="debug-stop" onClick={() => post({ t: 'chatStop' })}>
              Stop
            </Btn>
          ) : null}
          <Btn icon="send" disabled={!text.trim() || Boolean(streaming)} title={streaming ? 'Wait for the reply or press Stop' : undefined} onClick={send}>
            Send
          </Btn>
        </div>
      </div>
    </section>
  );
}

function ChatRow({ entry, streaming }: { entry: ChatEntryView; streaming: boolean }) {
  if (entry.kind === 'run' && entry.run) {
    const r = entry.run;
    const icon = r.status === 'running' ? 'sync' : r.status === 'done' ? 'pass' : 'error';
    return (
      <details className={`chat-run chat-run-${r.status}`} open={r.status === 'running' ? true : undefined}>
        <summary>
          <Icon name={icon} spin={r.status === 'running'} />
          <span className="run-role">{r.role}</span>
          <span className="run-label">{r.label}</span>
          {r.model ? <span className="run-model hint"> ({r.model})</span> : null}
          {r.status === 'running' && r.detail ? <span className="run-why hint"> {r.detail.split('\n').at(-1)}</span> : null}
          {r.status === 'failed' && r.detail ? <span className="run-why hint"> {r.detail.split('\n')[0]} Open for details.</span> : null}
          <span className="sr-only">{r.status === 'running' ? 'Running' : r.status === 'done' ? 'Finished' : 'Failed'}</span>
        </summary>
        <pre className="run-detail">{r.detail ?? 'No details.'}</pre>
      </details>
    );
  }
  return (
    <div className={`chat-msg chat-${entry.kind}`}>
      <div className="chat-who">{WHO[entry.kind]}</div>
      <div className="chat-text">
        {entry.text}
        {streaming ? <span className="caret" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}
