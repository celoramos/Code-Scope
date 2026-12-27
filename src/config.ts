import * as vscode from 'vscode';
import { readAnimationSpeed, type AnimationSpeed } from './animationSpeed';
import type { Limits } from './debug/dapCollector';
import { chooseLanguage, LANGUAGE_SETTINGS } from './language';
import type { FrameOptions } from './model/frame';
import type { Language } from './model/messages';

export type { AnimationSpeed };

export interface Settings {
  limits: Limits;
  frame: FrameOptions;
  animationSpeed: AnimationSpeed;
  revealOnDebug: boolean;
  pauseOnErrors: boolean;
}

/** Lê as configurações codeScope.* a cada uso, para pegar mudanças sem recarregar. */
export function readSettings(): Settings {
  const c = vscode.workspace.getConfiguration('codeScope');
  return {
    limits: {
      maxElements: clamp(c.get('maxElements', 50), 1, 500),
      maxArrays: 20,
    },
    frame: {
      valueNames: new Set(c.get<string[]>('valueNames', []).map((n) => n.toLowerCase())),
      beginnerMode: c.get('beginnerMode', true),
      language: uiLanguage(),
    },
    animationSpeed: readAnimationSpeed(c.get('animationSpeed')),
    revealOnDebug: c.get('revealOnDebug', true),
    pauseOnErrors: c.get('pauseOnErrors', true),
  };
}

/** O idioma do painel e dos avisos: o de codeScope.language ou, no automático, o do editor e do computador. */
export function uiLanguage(): Language {
  return chooseLanguage(vscode.workspace.getConfiguration('codeScope').get('language'), vscode.env.language, Intl.DateTimeFormat().resolvedOptions().locale);
}

/** Guarda o idioma escolhido no painel. Se o projeto tem o dele, a troca é nele: o do projeto vale mais. */
export async function saveLanguage(language: Language) {
  const config = vscode.workspace.getConfiguration('codeScope');
  const target = config.inspect('language')?.workspaceValue === undefined ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
  await config.update('language', LANGUAGE_SETTINGS[language], target);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(Math.max(Math.round(n), min), max);
}
