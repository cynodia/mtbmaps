import type MtbMapApplication from '../ts/MtbMapApplication';

declare global {
    /** Set by src/app before the map is initialised; also readable as window.application. */
    var application: MtbMapApplication;

    /** True with ?printRender=true: black, heavier trails and no map controls. */
    var printRender: boolean;

    /** Google Analytics command queue, shared with the gtag.js script in index.html. */
    var dataLayer: unknown[];

    /** Injected by webpack's DefinePlugin. */
    const BUILD_version: string;
    const BUILD_buildDate: string;
    const CONFIG_buildType: 'DEBUG' | 'PROD';

    /**
     * The parts of vis.js used for the elevation charts. The library is a browser global from
     * lib/vis.min.js without type declarations; options are passed through unchecked.
     */
    namespace vis {
        class DataSet {
            constructor();
            add(item: object): unknown;
        }

        class Graph2d {
            constructor(container: HTMLElement | null, data: DataSet, options: object);
        }

        class Graph3d {
            constructor(container: HTMLElement | null, data: DataSet, options: object);
        }
    }
}
