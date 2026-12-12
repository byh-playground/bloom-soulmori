import { chromium } from 'playwright';
import { buildPwa } from './vendor/gamekit/pwa-build.mjs';

const executablePath = process.env.PWA_CHROMIUM_EXECUTABLE;
const browser = executablePath ? { launch: () => chromium.launch({ executablePath }) } : chromium;

await buildPwa({
    chromium: browser,
    name: '소울모리',
    shortName: '소울모리',
    description: '쓰러진 자리에서, 영혼과 다시 싸워라.',
    lang: 'ko',
    icon: 'src/assets/app-icon.svg',
    maskableIcon: 'src/assets/app-icon.svg',
    share: 'src/assets/app-share.svg',
    themeColor: '#182b26',
    backgroundColor: '#182b26',
    startUrl: './',
    scope: './',
    crossOriginIsolation: true,
    siteUrl: 'https://byh-playground.github.io/bloom-soulmori/',
    html: 'index.html',
    out: '.',
    check: process.argv.includes('--check'),
});
