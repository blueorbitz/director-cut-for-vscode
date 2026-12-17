// TEST ONLY. A scripted language model provider, vendor "dc-fake". Never shipped (test/** is in .vscodeignore).
const vscode = require('vscode');

const info = (id, name, toolCalling) => ({
  id,
  name,
  family: 'dc-fake',
  version: '1',
  maxInputTokens: 8000,
  maxOutputTokens: 1000,
  isUserSelectable: true,
  capabilities: { toolCalling }
});

const MODELS = [info('tools', 'DC Fake Tools', true), info('plain', 'DC Fake Plain', false), info('blocked', 'DC Fake Blocked', true), info('slow', 'DC Fake Slow', true)];

const textOf = (m) => m.content.filter((p) => p instanceof vscode.LanguageModelTextPart).map((p) => p.value).join('');

function activate(context) {
  const provider = {
    provideLanguageModelChatInformation: async () => MODELS,
    provideTokenCount: async (_model, text) => (typeof text === 'string' ? text.length : 10),
    provideLanguageModelChatResponse: async (model, messages, options, progress, token) => {
      if (model.id === 'blocked') throw vscode.LanguageModelError.Blocked('scripted block');
      if (model.id === 'slow') {
        for (let i = 0; i < 50; i++) {
          if (token.isCancellationRequested) return;
          progress.report(new vscode.LanguageModelTextPart(`tick${i} `));
          await new Promise((r) => setTimeout(r, 100));
        }
        return;
      }
      const last = messages[messages.length - 1];
      const result = last.content.find((p) => p instanceof vscode.LanguageModelToolResultPart);
      if (result) {
        // Copilot Auto needs a text part next to tool results. Report whether the client kept one.
        const hasText = last.content.some((p) => p instanceof vscode.LanguageModelTextPart && p.value.trim().length > 0);
        const value = result.content.map((p) => p.value).join('');
        progress.report(new vscode.LanguageModelTextPart(`RESULT:${value} hasText:${hasText}`));
        return;
      }
      const prompt = textOf(last);
      if (options.tools && options.tools.some((t) => t.name === 'add_numbers') && /add/i.test(prompt)) {
        progress.report(new vscode.LanguageModelTextPart('Calling the tool. '));
        progress.report(new vscode.LanguageModelToolCallPart('call-1', 'add_numbers', { a: 17, b: 25 }));
        return;
      }
      progress.report(new vscode.LanguageModelTextPart(`fake says: ${prompt}`));
    }
  };
  context.subscriptions.push(vscode.lm.registerLanguageModelChatProvider('dc-fake', provider));
}

function deactivate() {}
module.exports = { activate, deactivate };
