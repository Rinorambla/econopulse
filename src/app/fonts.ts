// Typefaces shared by the home page and the terminal pages. Declared once so
// every page that uses them gets the same files.
import { Newsreader, IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';

export const display = Newsreader({ subsets: ['latin'], style: ['normal', 'italic'], axes: ['opsz'], variable: '--font-home-display', display: 'swap' });
export const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-home-sans', display: 'swap' });
export const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-home-mono', display: 'swap' });
