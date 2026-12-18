import {readFileSync} from 'node:fs';

/** Puts the markup of the page in the document: the body of index.html with the trail panel filled in. Scripts do not run. */
export function loadPage(): void {
    const page = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html');
    page.querySelectorAll('script').forEach((script) => script.remove());
    document.body.className = '';
    document.body.removeAttribute('style');
    document.body.innerHTML = page.body.innerHTML;
    document.getElementById('trailcontent')!.innerHTML = readFileSync('html/trailcontent.html', 'utf8');
}
