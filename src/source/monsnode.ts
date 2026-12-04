import { load } from 'cheerio';
import type { Video } from '../types.js';

export async function fetchMonsode(): Promise<Video[]> {
    const html = await fetch('https://monsnode.com/').then((res) => res.text());
    return parseMonsode(html);
}

export function parseMonsode(html: string): Video[] {
    const $ = load(html);

    const videos: Video[] = $('.listn > a')
        .toArray()
        .map((el) => ({
            thumbnail: $(el).children('img').attr('src'),
            src: $(el).attr('href'),
        }))
        .filter((v): v is Video => typeof v.thumbnail === 'string' && typeof v.src === 'string');

    return videos;
}
