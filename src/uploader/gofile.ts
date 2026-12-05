import { makeHeaders } from '../headers.js';
import { fetchPublicUrl, isDiscordCdnUrl } from '../url.js';

export async function gofile(url: string): Promise<string> {
    // TODO Deno Deployでcdnミラーを作る
    if (isDiscordCdnUrl(url)) return url;

    // The URL comes from scraped data: refuse a private address (and a redirect to one) before fetching it.
    const resp = await fetchPublicUrl(url, { headers: makeHeaders({}) });
    if (Number(resp.headers.get('Content-Length') || 0) < 500) return url;
    console.log('file was fetched');

    let fileName = 'video.mp4';
    // Keep only the last path segment, and only harmless characters: the name comes from an outside page.
    const name = new URL(url).pathname
        .split('/')
        .filter(Boolean)
        .pop();
    if (name && name.includes('.')) {
        fileName = name.replace(/[^\w.\-]/g, '_').slice(0, 128) || fileName;
    }

    const acc: any = await fetch('https://api.gofile.io/accounts', {
        method: 'POST',
        headers: makeHeaders({}),
    }).then((res) => res.json());
    const token = acc['data']['token'];

    const folder: any = await fetch('https://api.gofile.io/contents/createfolder', {
        method: 'POST',
        headers: {
            ...makeHeaders({}),
            authorization: 'Bearer ' + token,
            'content-type': 'application/json',
        },
        body: JSON.stringify({ parentFolderId: acc['data']['rootFolder'], public: true }),
    }).then((res) => res.json());

    const form = new FormData();
    form.append('token', token);
    form.append('folderId', folder['data']['id']);
    form.append('file', await resp.blob(), fileName);

    const result: any = await fetch('https://upload.gofile.io/uploadfile', {
        method: 'POST',
        headers: makeHeaders({}),
        body: form,
    }).then((res) => res.json());

    if (!result['data']['downloadPage']) throw Error('upload failure');
    return result['data']['downloadPage'];
}
