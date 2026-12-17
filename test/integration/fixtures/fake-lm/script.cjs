// TEST ONLY. The scripted crew: decides the next reply from the role marker ("ROLE: director" ...) on the first line
// of the first user message and from the tool calls already made. Pure function, so it is easy to reason about.
const { STORYBOARDS, sceneTsx, brokenSceneTsx } = require('./scenes.cjs');

const text = (m) => m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('');

function scriptedReply(messages) {
  const first = messages[0] ? text(messages[0]) : '';
  const role = (/^ROLE: (\S+)/m.exec(first) || [])[1] || 'unknown';
  const calls = messages.flatMap((m) => m.parts.filter((p) => p.type === 'toolCall'));
  const results = messages.flatMap((m) => m.parts.filter((p) => p.type === 'toolResult')).map((p) => p.text);
  const called = (name) => calls.some((c) => c.name === name);
  const task = (/# Task\n([\s\S]*?)(?:\n# |$)/.exec(first) || [])[1] || '';
  const call = (name, input) => ({ role, call: { name, input } });
  const say = (t) => ({ role, text: t });

  switch (role) {
    case 'director': {
      if (!called('get_job')) return call('get_job', {});
      const variant = (/#variant:(\w+)/.exec(results.join('\n') + first) || [])[1] || 'main';
      if (variant === 'thirdparty') {
        if (!called('explore_url')) return call('explore_url', { url: 'https://example.com' });
        if (!called('request_confirmation')) return call('request_confirmation', { url: 'https://example.com', reason: 'The brief names this site.' });
        return say('Waiting for you to allow example.com.');
      }
      if (!called('analyze_project')) return call('analyze_project', {});
      if (!called('save_storyboard')) return call('save_storyboard', { scenes: STORYBOARDS[variant] || STORYBOARDS.main, summary: `Scripted storyboard (${variant}).` });
      return say('The storyboard is saved. Review it and confirm.');
    }
    case 'voiceover': {
      if (called('synthesize_scene')) return say('Narration made.');
      const exact = /"""\n([\s\S]*?)\n"""/.exec(task);
      const title = (/\("([^"]*)"/.exec(task) || [])[1] || 'this scene';
      return call('synthesize_scene', { text: exact ? exact[1] : `This scene shows ${title}.` });
    }
    case 'scene-builder': {
      if (called('write_scene') && !/^errors/.test(results[results.length - 1] || '')) return say('The scene is written.');
      const kind = (/kind (\w+)/.exec(task) || [])[1] || 'faux';
      const title = (/\("([^"]*)"/.exec(task) || [])[1] || '';
      if (/type error/i.test(title)) return call('write_scene', { sceneTsx: brokenSceneTsx() });
      const feedback = /"""\n([\s\S]*?)\n"""/.exec(task);
      return call('write_scene', { sceneTsx: sceneTsx(kind, feedback ? feedback[1].slice(0, 60) : '') });
    }
    case 'capture':
      return called('capture_scene') ? say('Recorded.') : call('capture_scene', {});
    default:
      return say('The job is on track.');
  }
}

module.exports = { scriptedReply };
