import {vi} from 'vitest';

/** [lat, lng] or [lat, lng, elevation]; without an elevation the point gets no <ele>. */
export type Point = [number, number, number?];

/** Metres per degree of latitude on the sphere used by calcCrow. */
export const METRES_PER_DEGREE = 6371000 * Math.PI / 180;

export function gpx(points: Point[]): string {
    const trkpts = points.map(([lat, lng, ele]) =>
        `<trkpt lat="${lat}" lon="${lng}">${ele === undefined ? '' : `<ele>${ele}</ele>`}</trkpt>`);
    return `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>${trkpts.join('')}</trkseg></trk></gpx>`;
}

/** Points going straight north from a start point, one per step in metres. */
export function northwards(lat: number, lng: number, steps: number[], elevations: number[] = []): Point[] {
    let metres = 0;
    return [0, ...steps].map((step, i) => {
        metres += step;
        return [lat + metres / METRES_PER_DEGREE, lng, elevations[i] ?? 0];
    });
}

export interface GpxServer {
    /** Requested URLs, in order. */
    requests: string[];
    /** While true, requests wait for release(). */
    hold: boolean;
    /** Answers the requests that are waiting. */
    release(): void;
}

/** Answers $.ajax with the given files, parsed to XML as jQuery does; any other URL fails. */
export function serveGpx(files: Record<string, string>): GpxServer {
    let waiting: (() => void)[] = [];
    const server: GpxServer = {
        requests: [],
        hold: false,
        release() {
            const answers = waiting;
            waiting = [];
            answers.forEach((answer) => answer());
        }
    };
    const ajax = (settings: JQuery.AjaxSettings) => {
        const url = settings.url!;
        server.requests.push(url);
        const answer = () => {
            if (url in files) {
                const xml = new DOMParser().parseFromString(files[url], 'text/xml');
                (settings.success as unknown as (data: XMLDocument) => void)(xml);
            } else {
                (settings.error as unknown as () => void)();
            }
        };
        if (server.hold) {
            waiting.push(answer);
        } else {
            answer();
        }
    };
    vi.spyOn($, 'ajax').mockImplementation(ajax as unknown as typeof $.ajax);
    return server;
}

/** Lets promise callbacks run. */
export async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}
