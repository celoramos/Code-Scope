import type { Language } from './model/messages';

/** O valor de codeScope.language para cada idioma do painel. O outro valor, "auto", segue o editor. */
export const LANGUAGE_SETTINGS: Record<Language, string> = { pt: 'pt-br', en: 'en' };

const inPortuguese = (locale: string) => /^pt\b/i.test(locale);

/**
 * O idioma do painel. A escolha da pessoa vale mais que tudo. Sem ela, vale o idioma do editor. Só que o VS Code fica
 * em inglês até alguém instalar o pacote de idioma dele, e quem começa hoje não sabe disso: com o editor em inglês
 * num computador em português, o painel fala português.
 */
export function chooseLanguage(setting: unknown, editor: string, system: string): Language {
  if (setting === LANGUAGE_SETTINGS.pt) return 'pt';
  if (setting === LANGUAGE_SETTINGS.en) return 'en';
  return inPortuguese(editor) || (/^en\b/i.test(editor) && inPortuguese(system)) ? 'pt' : 'en';
}
