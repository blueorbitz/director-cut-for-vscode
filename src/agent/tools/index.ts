// Registers every tool a model can call. This list is the whole surface: gates are not in it.
import { analyzeProjectTool } from './analyzeProject';
import type { ToolEnv } from './env';
import { exploreUrlTool, requestConfirmationTool } from './exploreUrl';
import { getJobTool, listArtifactsTool, listFilesTool, readFileTool } from './readTools';
import { captureSceneTool, getExampleTool, synthesizeSceneTool, writeSceneTool } from './sceneTools';
import { addSceneTool, editStoryboardTool, queueEditTool, saveStoryboardTool } from './storyboardTools';
import type { ToolRegistry } from '../toolRegistry';

export function registerAllTools(registry: ToolRegistry, env: ToolEnv): void {
  for (const make of [
    getJobTool,
    readFileTool,
    listFilesTool,
    listArtifactsTool,
    analyzeProjectTool,
    exploreUrlTool,
    requestConfirmationTool,
    saveStoryboardTool,
    addSceneTool,
    editStoryboardTool,
    queueEditTool,
    captureSceneTool,
    synthesizeSceneTool,
    getExampleTool,
    writeSceneTool
  ]) {
    registry.register(make(env));
  }
}
