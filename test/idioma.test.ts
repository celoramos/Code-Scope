import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseLanguage, LANGUAGE_SETTINGS } from '../src/language';
import { PANEL_STRINGS } from '../src/webview/strings';
import { viewerShell } from '../src/webview/viewerPage';
import { axeJs, openPanel } from './panel';

describe('idioma do Code Scope', () => {
  it('no automático, fala português com quem usa o VS Code ou o computador em português', () => {
    const auto = (editor: string, system: string) => chooseLanguage('auto', editor, system);
    assert.equal(auto('pt-br', 'en-US'), 'pt');
    // Sem o pacote de idioma, o VS Code fica em inglês até no computador de quem está no Brasil.
    assert.equal(auto('en', 'pt-BR'), 'pt');
    assert.equal(auto('en', 'en-US'), 'en');
    // Quem pôs o editor em outra língua escolheu não usar o português.
    assert.equal(auto('es', 'pt-BR'), 'en');
  });

  it('a escolha da pessoa vale mais que o editor e o computador', () => {
    assert.equal(chooseLanguage('en', 'pt-br', 'pt-BR'), 'en');
    assert.equal(chooseLanguage('pt-br', 'en', 'en-US'), 'pt');
    // Valor estranho no settings.json vale como automático.
    assert.equal(chooseLanguage('klingon', 'en', 'en-US'), 'en');
    assert.equal(chooseLanguage(undefined, 'pt-br', 'en-US'), 'pt');
  });

  it('a opção do package.json tem os mesmos valores que o código entende', () => {
    const { contributes } = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8')) as { contributes: { configuration: { properties: Record<string, { enum?: string[]; default?: unknown }> } } };
    const option = contributes.configuration.properties['codeScope.language'];
    assert.deepEqual([option?.enum, option?.default], [['auto', ...Object.values(LANGUAGE_SETTINGS)], 'auto']);
  });

  for (const language of ['pt', 'en'] as const) {
    it(`o painel em ${language} mostra os dois idiomas, com o atual marcado, e o clique pede a troca`, () => {
      const { doc, sent } = openPanel(language);
      const buttons = [...doc.querySelectorAll<HTMLButtonElement>('#language button')];
      // Cada idioma com o nome que ele mesmo se dá: quem não lê inglês acha o português, e o contrário.
      assert.deepEqual(buttons.map((b) => [b.textContent, b.lang, b.getAttribute('aria-pressed')]), [
        ['Português', 'pt-BR', String(language === 'pt')],
        ['English', 'en', String(language === 'en')],
      ]);
      assert.equal(doc.getElementById('language')?.getAttribute('aria-label'), PANEL_STRINGS[language].html.language);
      buttons.forEach((b) => b.click());
      const other = language === 'pt' ? 'en' : 'pt';
      assert.deepEqual(sent.flatMap((m) => (m.type === 'language' ? [m.language] : [])), [other]);
    });
  }

  it('a troca de idioma não quebra o leitor de tela', async () => {
    const { doc } = openPanel('en');
    const win = doc.defaultView as unknown as { eval(code: string): unknown; axe: { run(root: Element): Promise<{ violations: { id: string }[] }> } };
    win.eval(axeJs);
    const { violations } = await win.axe.run(doc.querySelector('.panel-foot') as Element);
    assert.equal(violations.map((v) => v.id).join(), '');
  });

  it('a página salva não oferece a troca: ela já saiu num idioma só', () => {
    assert.doesNotMatch(viewerShell({ language: 'pt', css: '', js: '' }), /id="language"/);
  });
});
