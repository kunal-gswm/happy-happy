import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const webBrand = path.resolve('apps/web/public/brand');
const desktopAssets = path.resolve('apps/desktop/assets');
fs.mkdirSync(desktopAssets, { recursive: true });

const iconSvg = fs.readFileSync(path.join(webBrand, 'logo-icon.svg'), 'utf8');
const faviconSvg = fs.readFileSync(path.join(webBrand, 'favicon.svg'), 'utf8');

for (const size of [1024, 512, 256, 64, 32, 16]) {
  const resvg = new Resvg(iconSvg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  });
  const png = resvg.render().asPng();
  fs.writeFileSync(path.join(webBrand, `icon-${size}.png`), png);
  if (size >= 256) {
    fs.writeFileSync(path.join(desktopAssets, `icon-${size}.png`), png);
  }
}

for (const size of [64, 32, 16]) {
  const resvg = new Resvg(faviconSvg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  });
  const png = resvg.render().asPng();
  fs.writeFileSync(path.join(webBrand, `favicon-${size}.png`), png);
}

fs.copyFileSync(path.join(webBrand, 'logo-icon.svg'), path.join(desktopAssets, 'icon.svg'));
console.log('Generated brand PNGs in', webBrand, 'and', desktopAssets);
