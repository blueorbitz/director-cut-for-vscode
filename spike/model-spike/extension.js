// Throwaway spike. Answers 3 questions for any model in the Chat picker:
//  Q1 Is it visible to vscode.lm.selectChatModels()?
//  Q2 Does it arrive as request.model in a chat participant?
//  Q3 Does tool calling work through model.sendRequest (call a tool, get result back, use it)?
const vscode = require('vscode');

let out;
const log = (s) => out.appendLine(s);
const label = (m) => `${m.vendor} / ${m.id} / ${m.family} / "${m.name}"`;

function describe(m) {
  return `${label(m)}  maxIn=${m.maxInputTokens}`;
}

const TOOL = {
  name: 'add_numbers',
  description: 'Adds two numbers and returns the sum. Always use this tool for addition.',
  inputSchema: {
    type: 'object',
    properties: { a: { type: 'number' }, b: { type: 'number' } },
    required: ['a', 'b']
  }
};

// Runs the 3-step tool test on one model. Returns { ok, steps[] }.
async function toolTest(model, token) {
  const steps = [];
  const add = (name, pass, detail) => {
    steps.push({ name, pass, detail });
    log(`  [${pass ? 'PASS' : 'FAIL'}] ${name}: ${detail}`);
  };
  try {
    // No system messages in this API, so the instruction is a user message.
    const first = vscode.LanguageModelChatMessage.User(
      'Use the add_numbers tool to add 17 and 25. Do not compute it yourself. After the tool result, reply with only the number.'
    );
    const messages = [first];
    const res1 = await model.sendRequest(messages, { tools: [TOOL] }, token);
    let text1 = '';
    let call;
    for await (const part of res1.stream) {
      if (part instanceof vscode.LanguageModelTextPart) text1 += part.value;
      else if (part instanceof vscode.LanguageModelToolCallPart) call = part;
    }
    if (!call) {
      add('model emits a tool call', false, `no tool call. Text was: ${text1.slice(0, 120)}`);
      return steps;
    }
    add('model emits a tool call', true, `${call.name}(${JSON.stringify(call.input)})`);
    const sum = Number(call.input.a) + Number(call.input.b);
    add('tool arguments are correct', sum === 42, `a+b=${sum}`);

    messages.push(vscode.LanguageModelChatMessage.Assistant([new vscode.LanguageModelToolCallPart(call.callId, call.name, call.input)]));
    messages.push(
      vscode.LanguageModelChatMessage.User([
        new vscode.LanguageModelToolResultPart(call.callId, [new vscode.LanguageModelTextPart(String(sum))])
      ])
    );
    const readText = async (res) => {
      let t = '';
      for await (const part of res.stream) {
        if (part instanceof vscode.LanguageModelTextPart) t += part.value;
      }
      return t;
    };
    let text2;
    try {
      // Variant A: the follow-up message holds only the tool result.
      text2 = await readText(await model.sendRequest(messages, { tools: [TOOL] }, token));
      add('follow-up with tool result only', text2.includes('42'), `final text: ${text2.trim().slice(0, 120)}`);
    } catch (e) {
      add('follow-up with tool result only', false, `${e && e.message ? e.message : e}`);
      // Variant B: tool result plus a short text part in the same user message.
      messages[messages.length - 1] = vscode.LanguageModelChatMessage.User([
        new vscode.LanguageModelToolResultPart(call.callId, [new vscode.LanguageModelTextPart(String(sum))]),
        new vscode.LanguageModelTextPart('Here is the tool result. Reply with only the number.')
      ]);
      text2 = await readText(await model.sendRequest(messages, { tools: [TOOL] }, token));
      add('follow-up with tool result + text part', text2.includes('42'), `final text: ${text2.trim().slice(0, 120)}`);
    }
  } catch (e) {
    const code = e && e.code ? ` code=${e.code}` : '';
    add('request completed without error', false, `${e && e.message ? e.message : e}${code}`);
  }
  return steps;
}

function summary(steps) {
  return steps.every((s) => s.pass) ? 'ALL PASS' : 'SOME FAILED';
}

async function listAll() {
  const models = await vscode.lm.selectChatModels();
  log(`selectChatModels() returned ${models.length} model(s):`);
  for (const m of models) log('  ' + describe(m));
  return models;
}

function activate(context) {
  out = vscode.window.createOutputChannel('DC Spike');
  context.subscriptions.push(out);
  log(`VS Code ${vscode.version}. DC Spike active.`);

  context.subscriptions.push(
    vscode.commands.registerCommand('dcSpike.showLog', () => out.show(true)),

    vscode.commands.registerCommand('dcSpike.listModels', async () => {
      out.show(true);
      log('--- Q1: which models can an extension see? ---');
      const models = await listAll();
      const byVendor = {};
      for (const m of models) byVendor[m.vendor] = (byVendor[m.vendor] || 0) + 1;
      vscode.window.showInformationMessage(`DC Spike: ${models.length} models. By vendor: ${JSON.stringify(byVendor)}. See Output > DC Spike.`);
    }),

    vscode.commands.registerCommand('dcSpike.testModel', async () => {
      out.show(true);
      log('--- Q1 + Q3: pick any visible model and test it ---');
      const models = await listAll();
      if (!models.length) {
        vscode.window.showWarningMessage('DC Spike: no models visible to extensions.');
        return;
      }
      const pick = await vscode.window.showQuickPick(
        models.map((m) => ({ label: m.name, description: `${m.vendor} / ${m.id}`, detail: `tools: ${JSON.stringify(m.capabilities)}`, m })),
        { placeHolder: 'Model to test', matchOnDescription: true }
      );
      if (!pick) return;
      log(`Testing ${describe(pick.m)}`);
      const steps = await toolTest(pick.m, new vscode.CancellationTokenSource().token);
      log(`RESULT for ${pick.m.id}: ${summary(steps)}`);
      vscode.window.showInformationMessage(`DC Spike ${pick.m.id}: ${summary(steps)}. See Output > DC Spike.`);
    })
  );

  // Q2 + Q3: the model the user picked in the Chat picker arrives as request.model.
  const participant = vscode.chat.createChatParticipant('dcspike.director', async (request, _ctx, stream, token) => {
    out.show(true);
    const m = request.model;
    log('--- Q2: model that arrived in the @dcspike chat handler ---');
    log(describe(m));
    stream.markdown(`**Q2. Model received from the Chat picker**\n\n- vendor: \`${m.vendor}\`\n- id: \`${m.id}\`\n- family: \`${m.family}\`\n- name: ${m.name}\n- maxInputTokens: ${m.maxInputTokens}\n\n`);

    const visible = (await vscode.lm.selectChatModels()).some((x) => x.id === m.id && x.vendor === m.vendor);
    log(`Q1 check: picked model is in selectChatModels(): ${visible}`);
    stream.markdown(`**Q1.** Picked model is listed by \`selectChatModels()\`: **${visible ? 'YES' : 'NO'}**\n\n`);

    stream.progress('Running the tool-calling test...');
    const steps = await toolTest(m, token);
    stream.markdown('**Q3. Tool calling**\n\n' + steps.map((s) => `- ${s.pass ? 'PASS' : 'FAIL'}: ${s.name} (${s.detail.replace(/\n/g, ' ')})`).join('\n') + `\n\n**${summary(steps)}**\n\nNow switch the model in the picker and send another message.`);
  });
  context.subscriptions.push(participant);
}

function deactivate() {}
module.exports = { activate, deactivate };
