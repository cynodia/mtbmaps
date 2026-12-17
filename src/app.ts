import "./css/common.css";
import MtbMapApplication from "./ts/MtbMapApplication";
import 'leaflet/dist/leaflet.css';
import mmConfigurations from './ts/Config';

window.dataLayer = window.dataLayer || [];
function gtag(...args: unknown[]): void;
function gtag(){ dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'UA-135266495-1');

function getUrlParameter(sParam: string): string | true | undefined {
    const params = new URLSearchParams(window.location.search);
    if (!params.has(sParam)) {
        return undefined;
    }

    const value = params.get(sParam)!;
    return value === '' ? true : value;
}

$( function() {
    $('#trailcontent').load('html/trailcontent.html', () => {
        console.log("Init app");

        let config: string | null = null;

        let urlParam = getUrlParameter("c");
        if(typeof urlParam === 'string' && Object.prototype.hasOwnProperty.call(mmConfigurations, urlParam)) {
            config = urlParam;
        }

        urlParam = getUrlParameter("printRender");
        if(urlParam && urlParam === "true") {
            window.printRender = true;
        } else {
            window.printRender = false;
        }

        console.log("Using configuration: " + config);
        window.application = new MtbMapApplication(config, getUrlParameter("view") === "3d");

        console.log("Init maps...");
        /* Overrides /addons */
        window.application.initMap();
    });
});
