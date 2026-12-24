// Blood syntax follows the upstream v0.0.22 editor grammars.
(() => {
    'use strict';

    function blood(hljs) {
        const keywords = {
            $pattern: /[A-Za-z_][A-Za-z0-9_]*/,
            keyword: `
                namespace pub priv struct enum const test prop trait impl type
                service shareable extern default layer bundle linear dyn requires
                ensures needs fails where let mut move view is in from catch
                provide defer errdefer fn if else match loop while for continue
                return break try assert fail scope fork all race race_ok with_timeout
            `,
            built_in: `
                bool str u8 u16 u32 u64 i8 i16 i32 i64 f16 f32 f64
                simd buf Self Vec Option Result Map Set Box
            `,
            literal: 'true false',
        };
        const number = {
            className: 'number',
            variants: [
                { begin: /\b0[xX][0-9a-fA-F_]+(?:[iu](?:8|16|32|64))?\b/ },
                { begin: /\b0[oO][0-7_]+(?:[iu](?:8|16|32|64))?\b/ },
                { begin: /\b0[bB][01_]+(?:[iu](?:8|16|32|64))?\b/ },
                { begin: /\b[0-9][0-9_]*(?:\.[0-9][0-9_]*)?(?:[eE][+-]?[0-9][0-9_]*)?(?:[iu](?:8|16|32|64)|f(?:32|64))?\b/ },
            ],
        };
        const interpolation = {
            className: 'subst',
            begin: /\$\{/,
            end: /\}/,
            keywords,
        };
        const stringParts = [
            hljs.BACKSLASH_ESCAPE,
            { begin: /\$\$/ },
            interpolation,
            { className: 'variable', begin: /\$[A-Za-z_][A-Za-z0-9_]*/ },
        ];
        const strings = {
            className: 'string',
            variants: [
                hljs.END_SAME_AS_BEGIN({ begin: /\br(#*)"/, end: /"(#*)/ }),
                { begin: /"""(?=[ \t]*$)/, end: /^[ \t]*"""/, contains: stringParts },
                { begin: /\b[bc]"/, end: /"/, contains: [hljs.BACKSLASH_ESCAPE] },
                { begin: /"/, end: /"/, contains: stringParts },
                { begin: /'/, end: /'/, contains: [hljs.BACKSLASH_ESCAPE] },
            ],
        };
        interpolation.contains = [
            strings,
            number,
            { begin: /\{/, end: /\}/, contains: ['self', strings, number], keywords },
        ];

        return {
            name: 'Blood',
            disableAutodetect: true,
            keywords,
            contains: [
                hljs.C_LINE_COMMENT_MODE,
                strings,
                { begin: /\br#[A-Za-z_][A-Za-z0-9_]*/ },
                { className: 'meta', begin: /@#?[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/ },
                { className: 'type', begin: /\b[A-Z][A-Za-z0-9_]*\b/, keywords },
                number,
            ],
        };
    }

    // The head runs before mdBook's Highlight.js script. Its load event runs
    // after the library initializes but before book.js highlights the fences.
    function registerBlood() {
        const hljs = globalThis.hljs;
        if (hljs) {
            hljs.registerLanguage('blood', blood);
            document.removeEventListener('load', registerBlood, true);
        }
    }

    document.addEventListener('load', registerBlood, true);
})();
