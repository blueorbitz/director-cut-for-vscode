// The whole product, once: New Video from this project, brief, storyboard, confirm, build every scene, accept, final cut.
const L = require('./lib.cjs');
const { mp4Info } = require('./mp4.cjs');
const { assert, fs, path, vscode } = L;

const view = (api, jobId, step) => api.viewMessage(jobId, { t: 'setStep', step });

module.exports = {
  'the main path: brief to final.mp4': [async () => {
    const { api } = await L.activated();
    const jobId = await L.createJob({ variant: 'main', start: false });
    await L.shot('01-panel-brief');
    assert.ok(await api.viewMessage(jobId, { t: 'startUnderstanding' }));

    // Storyboard: 4 scenes, one of them a record scene of the fixture app.
    const sb = await L.waitState(jobId, (s) => s.status === 'storyboard_review', 'the storyboard', 180000);
    const board = JSON.parse(fs.readFileSync(path.join(L.jobsRoot(), jobId, 'storyboard.json'), 'utf8'));
    assert.strictEqual(board.scenes.length, 4, 'four scenes');
    const rec = board.scenes.filter((s) => s.kind === 'record');
    assert.strictEqual(rec.length, 1, 'one record scene');
    assert.ok(rec[0].steps.some((x) => x.action === 'goto') && rec[0].steps.some((x) => x.action === 'click'), 'goto and click steps');
    assert.strictEqual(sb.storyboardVersion, 1);
    await L.waitFor(async () => (await api.dumpWebview(jobId)).html.match(/class="scene-title"/g)?.length === 4, 'four storyboard rows in the panel', 30000);
    await L.shot('02-panel-storyboard');

    // Confirm: scenes build in order.
    assert.ok(await api.viewMessage(jobId, { t: 'confirm' }));
    await L.waitState(jobId, (s) => s.status === 'building', 'the build to start');
    await api.revealJob(jobId).catch(() => undefined);
    await L.waitState(jobId, (s) => Object.values(s.scenes).some((x) => x.status === 'building'), 'a scene to be building', 60000);
    await L.shot('03-jobs-tree-building');
    await L.shot('04-panel-scenes-building');
    const seen = [];
    const state = await L.waitState(jobId, (s) => {
      for (const id of L.sceneIds(s)) if (s.scenes[id].status === 'ready' && !seen.includes(id)) seen.push(id);
      return (s.status === 'scenes_review' && L.allIn(s, 'ready')) || L.sceneIds(s).some((id) => s.scenes[id].status === 'failed');
    }, 'every scene to be built', 15 * 60000);
    for (const id of L.sceneIds(state)) assert.notStrictEqual(state.scenes[id].status, 'failed', `scene ${id} failed: ${state.scenes[id].error}`);
    assert.deepStrictEqual(seen.slice(0, 4), board.scenes.map((s) => s.id), 'scenes finished in storyboard order');

    // Each scene folder has what the spec lists.
    for (const sc of board.scenes) {
      const v = state.scenes[sc.id].version;
      const dir = L.versionDir(jobId, sc.id, v);
      for (const f of ['scene.html', 'props.json', 'still.png', 'meta.json', 'cues.json']) assert.ok(fs.existsSync(path.join(dir, f)), `${sc.id}/v${v}/${f}`);
      assert.ok(fs.statSync(path.join(dir, 'still.png')).size > 1000, `${sc.id} still.png is a real image`);
      if (sc.kind === 'record') {
        assert.ok(fs.existsSync(path.join(dir, 'clip.mp4')) || fs.existsSync(path.join(dir, 'clip.webm')), 'record scene has a clip');
        assert.ok(fs.statSync(fs.existsSync(path.join(dir, 'clip.mp4')) ? path.join(dir, 'clip.mp4') : path.join(dir, 'clip.webm')).size > 5000, 'the clip is not empty');
        const events = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
        assert.ok(JSON.stringify(events).includes('/cart') || JSON.stringify(events).includes('click'), 'events show the clicks on the fixture app');
      } else {
        assert.ok(fs.existsSync(path.join(dir, 'preview.mp4')) && mp4Info(path.join(dir, 'preview.mp4')).bytes > 3000, `${sc.id} has a preview.mp4`);
      }
    }

    // The scene review shows the video.
    await view(api, jobId, 'scenes');
    await L.waitFor(async () => /Accept/i.test((await api.dumpWebview(jobId)).text), 'the scene review');
    await L.shot('05-panel-scene-review');

    // Accept all, then Make final cut.
    for (const sc of board.scenes) assert.ok(await api.viewMessage(jobId, { t: 'accept', sceneId: sc.id }), `accept ${sc.id}`);
    await L.waitState(jobId, (s) => L.sceneIds(s).every((id) => s.scenes[id].status === 'accepted'), 'every scene accepted', 30000);
    assert.ok(await api.viewMessage(jobId, { t: 'finalCut' }));
    await L.waitState(jobId, (s) => s.status === 'rendering', 'rendering to start', 30000).catch(() => undefined);
    await L.shot('06-panel-final-rendering', 200);
    const done = await L.waitState(jobId, (s) => s.status === 'done', 'the final cut', 15 * 60000);
    const out = L.outDir(jobId);
    const info = mp4Info(path.join(out, 'final.mp4'));
    assert.ok(info && info.bytes > 10 * 1024, `final.mp4 is more than 10 KB (${info && info.bytes})`);
    const sum = board.scenes.reduce((a, sc) => a + JSON.parse(fs.readFileSync(path.join(L.versionDir(jobId, sc.id, done.scenes[sc.id].version), 'meta.json'), 'utf8')).lengthSeconds, 0);
    assert.ok(info.seconds, 'the mp4 header has a duration');
    assert.ok(Math.abs(info.seconds - sum) <= sum * 0.2, `final.mp4 lasts ${info.seconds} s, scenes add up to ${sum} s`);
    for (const f of ['subtitles.srt', 'subtitles.vtt', 'script.md', 'storyboard.json']) assert.ok(fs.statSync(path.join(out, f)).size > 0, `out/${f}`);
    await view(api, jobId, 'final');
    await L.waitFor(async () => /final\.mp4|Final cut|Open/i.test((await api.dumpWebview(jobId)).text), 'the final step');
    await L.shot('07-panel-final-done');
    await vscode.commands.executeCommand('directorsCut.checkSetup');
    await L.shot('08-setup-report', 1500);
    console.log(`[e2e] final.mp4 ${info.bytes} bytes, ${info.seconds} s (scenes ${sum} s)`);
  }, 25 * 60000]
};
