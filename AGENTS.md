## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Testing and browser checks

Keep test and headless-browser temp data on `D:` (it has ample free space; avoid filling the system drive). Before running tests or browser checks:

```sh
mkdir -p /d/temp
export TEMP='D:\temp'
export TMP='D:\temp'
```

- Any script that creates temp files or browser profiles should honor `TEMP`/`TMP` (e.g. `mkdtempSync(join(tmpdir(), 'edge-flow-'))`) and use the `flow-*` or `edge-flow-*` prefixes.
- Cap test concurrency at 2–3 workers on this 8 GB machine, e.g. `pnpm vitest run --maxWorkers=2`. Run at most one headless browser at a time; parallel browsers exhaust memory.
- When launching headless Edge/Chrome for CDP checks, pass:

  ```
  --disable-component-update
  --disable-features=OptimizationGuideModelDownloading,OptimizationHints,Translate
  ```

  This skips the ~168 MB per-profile model download and avoids startup network requests.
- Clean up temp directories after the run:

  ```sh
  rm -rf /d/temp/flow-* /d/temp/edge-flow-*
  ```

  On PowerShell: `Remove-Item "$env:TEMP\flow-*","$env:TEMP\edge-flow-*" -Recurse -Force -ErrorAction SilentlyContinue`.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)
