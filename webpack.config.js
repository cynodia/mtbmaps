const path = require('path');
const { execSync } = require('child_process');
const webpack = require('webpack')
const CopyPlugin = require('copy-webpack-plugin');

function gitInfo() {
    try {
        const version = execSync('git describe --always --tags', { encoding: 'utf8' }).trim();
        const branch = execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf8' }).trim();
        return version + "/" + branch;
    } catch (e) {
        return 'unknown';
    }
}

const appVersion = gitInfo();
console.log("Version: " + appVersion);

module.exports = {
    entry: {
        app: './src/app.ts'
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                { from: 'index.html' },
                { from: 'index_mobile.html' },
                { from: 'favicon.ico' },
                { from: 'lib', to: 'lib' },
                { from: 'html', to: 'html' },
                { from: 'data', to: 'data' }
            ],
        }),
        new webpack.DefinePlugin({
            BUILD_version: JSON.stringify(appVersion),
            BUILD_buildDate: JSON.stringify((new Date()).toISOString().substr(0, 19)),
        }),
        new webpack.optimize.LimitChunkCountPlugin({
            maxChunks: 1,
        }),
        new webpack.ProvidePlugin({
            $: ['jquery', '$'],
            jQuery: ['jquery', 'jQuery'],
        }),
    ],
    output: {
        filename: 'mtbmaps.[name].min.js',
        path: path.resolve(__dirname, 'dist'),
        publicPath: "/",
        clean: true,
    },
    resolve: {
        extensions: ['.ts', '.js'],
    },
    module: {
        rules: [
            {
                test: /\.ts$/,
                // tsconfig.build.json leaves out the tests, which tsconfig.json (editor, typecheck) includes.
                use: { loader: 'ts-loader', options: { configFile: 'tsconfig.build.json' } },
                exclude: /node_modules/,
            },
            {
                test: /\.css$/,
                use: [
                    'style-loader',
                    'css-loader',
                ],
            },
            {
                test: /\.(png|svg|jpg|gif)$/,
                type: 'asset/resource',
            },
            {
                test: /\.(woff(2)?|ttf|eot)(\?.*)?$/,
                type: 'asset/resource',
                generator: {
                    filename: 'fonts/[name][ext]'
                }
            }
        ]
    },
};