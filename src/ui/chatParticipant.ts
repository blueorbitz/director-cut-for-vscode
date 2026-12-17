// @director chat participant (design 8.2). Uses the job thread through JobServiceApi.chatSend, with the model the user
// picked in the Chat picker (request.model). Buttons only OPEN panel steps. They never perform a gate (R14, R15).
import * as vscode from 'vscode';
import type { ChatModel } from '../agent/modelClient';
import type { JobServiceApi, JobSummary } from '../app/jobServiceApi';
import type { Logger } from '../core/ports';
import { STATUS_TEXT } from './jobsTreeModel';
import type { ModelState } from './modelState';
import { TRUST_FEATURES, untrustedText } from './trustText';

export const PARTICIPANT_ID = 'directorscut.director';

export interface ChatDeps {
  api: JobServiceApi;
  log: Logger;
  modelState: ModelState;
  /** Workspace Trust. An untrusted workspace gets one message instead of a model call. */
  isTrusted: () => boolean;
  /** Job selected in the tree, if any. */
  selectedJobId: () => string | undefined;
}

export function toModelInfo(m: vscode.LanguageModelChat): ChatModel {
  const caps = (m as unknown as { capabilities?: { supportsToolCalling?: boolean | number; toolCalling?: boolean | number } }).capabilities;
  return { id: m.id, vendor: m.vendor, name: m.name, family: m.family, maxInputTokens: m.maxInputTokens, toolCalling: Boolean(caps?.supportsToolCalling ?? caps?.toolCalling) };
}

const HELP = [
  'I am the Director\'s Cut crew. I turn your project into a narrated demo video.',
  '',
  '- `/new <what to show>` starts a new video',
  '- `/edit <change>` asks the crew to change the storyboard',
  '- `/feedback <scene> <note>` sends feedback on a scene',
  '- `/status` shows where the job is',
  '',
  'Confirming the storyboard, accepting scenes and making the final cut happen in the job panel, never in chat.'
].join('\n');

/** Picks the job to talk to: selected in the tree, else the only active one, else asks. Undefined when none. */
export async function resolveJob(api: JobServiceApi, selected: string | undefined): Promise<JobSummary | undefined> {
  const { jobs } = await api.listJobs();
  if (selected) {
    const hit = jobs.find((j) => j.id === selected);
    if (hit) return hit;
  }
  const open = jobs.filter((j) => !['done', 'cancelled', 'failed'].includes(j.status));
  if (open.length === 1) return open[0];
  const pool = open.length ? open : jobs;
  if (pool.length === 0) return undefined;
  if (pool.length === 1) return pool[0];
  const pick = await vscode.window.showQuickPick(
    pool.map((j) => ({ label: j.title, description: STATUS_TEXT[j.status], job: j })),
    { title: 'Which job?' }
  );
  return pick?.job;
}

function openButton(stream: vscode.ChatResponseStream, title: string, jobId: string, step?: string): void {
  stream.button({ command: 'directorsCut.openJob', title, arguments: step ? [jobId, step] : [jobId] });
}

export function registerChatParticipant(deps: ChatDeps): vscode.Disposable & { handler: vscode.ChatRequestHandler } {
  const { api, log } = deps;
  const handler: vscode.ChatRequestHandler = async (request, _ctx, stream, token) => {
    // The model the user chose in the Chat picker is the one we use (R16).
    const model = toModelInfo(request.model);
    await deps.modelState.set(model).catch(() => undefined);

    if (request.command === 'help') {
      stream.markdown(HELP);
      return {};
    }
    if (request.command === 'new') {
      stream.markdown(request.prompt ? `Starting a new video: ${request.prompt}\n\nOpen the form to review the brief before the crew starts.` : 'Tell me what to show, or open the form.');
      stream.button({ command: 'directorsCut.newVideo', title: 'New Video', arguments: request.prompt ? [{ prompt: request.prompt }] : [] });
      return {};
    }

    let job: JobSummary | undefined;
    try {
      job = await resolveJob(api, deps.selectedJobId());
    } catch (err) {
      stream.markdown(`I could not read your jobs: ${err instanceof Error ? err.message : String(err)}`);
      return {};
    }
    if (!job) {
      stream.markdown('There is no job yet. Start one with `/new`.');
      stream.button({ command: 'directorsCut.newVideo', title: 'New Video' });
      return {};
    }

    if (request.command === 'status') {
      const done = job.scenes.filter((s) => s.status === 'accepted').length;
      stream.markdown(
        `**${job.title}**: ${job.interrupted ? 'interrupted' : STATUS_TEXT[job.status].toLowerCase()}.\n\n` +
          `Storyboard v${job.storyboardVersion}, ${done} of ${job.scenes.length} scenes accepted.${job.hasOutput ? ' The final video is ready.' : ''}`
      );
      openButton(stream, 'Open job panel', job.id);
      if (job.status === 'storyboard_review') openButton(stream, 'Review storyboard to confirm', job.id, 'storyboard');
      if (job.status === 'scenes_review') openButton(stream, 'Review scenes', job.id, 'scenes');
      if (job.interrupted) stream.button({ command: 'directorsCut.resume', title: 'Resume job', arguments: [job.id] });
      return {};
    }

    const text =
      request.command === 'edit'
        ? `Change the storyboard: ${request.prompt}`
        : request.command === 'feedback'
          ? `Feedback on a scene: ${request.prompt}`
          : request.prompt;
    if (!text.trim()) {
      stream.markdown('What would you like to say to the crew?');
      return {};
    }
    const abort = new AbortController();
    const cancel = token.onCancellationRequested(() => {
      abort.abort();
      api.chatStop(job.id);
    });
    if (!deps.isTrusted()) {
      stream.markdown(untrustedText(TRUST_FEATURES.model));
      return {};
    }
    stream.progress('Asking the crew...');
    try {
      await api.chatSend(job.id, text, {
        model,
        signal: abort.signal,
        onDelta: (d) => stream.markdown(d)
      });
    } catch (err) {
      log.warn(`Chat failed for ${job.id}: ${err instanceof Error ? err.message : String(err)}`);
      stream.markdown(`\n\nThe crew could not answer: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      cancel.dispose();
    }
    openButton(stream, 'Open job panel', job.id);
    return {};
  };

  // A host without the chat API must not take the panel Chat tab down with it (C-14).
  if (typeof vscode.chat?.createChatParticipant !== 'function') {
    log.warn('This host has no chat API, so the @director participant is not registered. The panel Chat tab still works.');
    return { handler, dispose: () => undefined };
  }
  const participant = vscode.chat.createChatParticipant(PARTICIPANT_ID, handler);
  participant.iconPath = new vscode.ThemeIcon('device-camera-video');
  return Object.assign(participant, { handler });
}
