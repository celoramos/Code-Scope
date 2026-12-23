import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

/* As imagens que saem do repositório: o tour da extensão e o README, nos dois idiomas. */

const root = path.join(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (file: string) => JSON.parse(read(file));

describe('imagens do tour e do README', () => {
  const steps: { id: string; media: { image: string; altText: string } }[] = json('package.json').contributes.walkthroughs[0].steps;

  for (const [language, file] of [['en', 'package.nls.json'], ['pt', 'package.nls.pt-br.json']]) {
    it(`cada passo do tour tem a sua imagem, que existe e tem descrição (${language})`, () => {
      const texts: Record<string, string> = json(file);
      const say = (key: string) => texts[key.slice(1, -1)];
      const images = steps.map((s) => say(s.media.image));
      for (const image of images) assert.ok(fs.existsSync(path.join(root, image)), image);
      assert.equal(new Set(images).size, steps.length, 'dois passos com a mesma imagem');
      assert.equal(new Set(steps.map((s) => say(s.media.altText))).size, steps.length, 'dois passos com a mesma descrição');
    });
  }

  for (const file of ['README.md', 'README.pt-br.md']) {
    it(`toda imagem do ${file} existe`, () => {
      const images = [...read(file).matchAll(/src="(docs\/[^"]+)"/g)].map((m) => m[1]);
      assert.ok(images.length > 10);
      for (const image of images) assert.ok(fs.existsSync(path.join(root, image)), image);
    });
  }
});
