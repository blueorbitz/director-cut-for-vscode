// Role prompts and skills, bundled as text. esbuild loads .md with the text loader
// (esbuild.mjs); vitest does the same through a small plugin (vitest.config.mts).
import type { Role } from '../modelPicker';
import capture from './capture.md';
import chat from './chat.md';
import director from './director.md';
import sceneBuilder from './scene-builder.md';
import voiceover from './voiceover.md';
import captureSkill from '../../../skills/capture/SKILL.md';
import sceneBuilderSkill from '../../../skills/scene-builder/SKILL.md';
import stageshowSkill from '../../../skills/stageshow/SKILL.md';
import storyboardingSkill from '../../../skills/storyboarding/SKILL.md';
import voiceoverSkill from '../../../skills/voiceover/SKILL.md';

export const PROMPTS: Record<Role, string> = {
  director,
  capture,
  voiceover,
  'scene-builder': sceneBuilder,
  chat
};

export const SKILLS: Record<string, string> = {
  storyboarding: storyboardingSkill,
  capture: captureSkill,
  voiceover: voiceoverSkill,
  'scene-builder': sceneBuilderSkill,
  stageshow: stageshowSkill
};

const SKILLS_FOR: Record<Role, readonly string[]> = {
  director: ['storyboarding'],
  capture: ['capture'],
  voiceover: ['voiceover'],
  'scene-builder': ['scene-builder', 'stageshow'],
  chat: []
};

function stripFrontmatter(md: string): string {
  return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}

/** The role prompt followed by the skills the role follows. This is the start of the first user message. */
export function rolePromptFor(role: Role): string {
  const parts = [PROMPTS[role].trim()];
  for (const name of SKILLS_FOR[role]) {
    const skill = SKILLS[name];
    if (skill) parts.push(`# Skill: ${name}\n\n${stripFrontmatter(skill)}`);
  }
  return parts.join('\n\n');
}