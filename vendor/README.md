# Offline browser assets

The files below are byte-for-byte copies of the indicated npm package members, with local filenames where noted. No npm install, CDN, or network access is needed at runtime. Keep the three license files with the assets when redistributing them.

| Local file | npm package and version | Path inside the package | Format / license |
| --- | --- | --- | --- |
| `xterm.js` | [@xterm/xterm 5.5.0](https://registry.npmjs.org/@xterm/xterm/-/xterm-5.5.0.tgz) | `package/lib/xterm.js` | Browser UMD (`window.Terminal`), MIT |
| `xterm.css` | @xterm/xterm 5.5.0 | `package/css/xterm.css` | CSS, MIT |
| `xterm.LICENSE.txt` | @xterm/xterm 5.5.0 | `package/LICENSE` | MIT |
| `mono.woff2` | [@fontsource-variable/jetbrains-mono 6.0.2](https://registry.npmjs.org/@fontsource-variable/jetbrains-mono/-/jetbrains-mono-6.0.2.tgz) | `package/files/jetbrains-mono-latin-wght-normal.woff2` | JetBrains Mono 2.211, normal Latin variable WOFF2, `wght` 100–800 |
| `jetbrains-mono.LICENSE.txt` | @fontsource-variable/jetbrains-mono 6.0.2 | `package/LICENSE` | SIL OFL 1.1 |
| `inter.woff2` | [@fontsource-variable/inter 6.0.2](https://registry.npmjs.org/@fontsource-variable/inter/-/inter-6.0.2.tgz) | `package/files/inter-latin-wght-normal.woff2` | Inter 4.001 (git-66647c0bb), normal Latin variable WOFF2, `wght` 100–900 |
| `inter.LICENSE.txt` | @fontsource-variable/inter 6.0.2 | `package/LICENSE` | SIL OFL 1.1 |

Both fonts default to weight 400. Other scripts and some symbols need a fallback font. The upstream JS mentions a local debug source map. That optional map is not distributed here and is not needed by the terminal.

## Verification

For each tarball, the SHA-512 of the downloaded archive was checked against the npm registry's `dist.integrity` before extraction. To repeat the check, compare the Base64-encoded SHA-512 digest of each `.tgz` with the value following `sha512-` below.

```text
xterm-5.5.0.tgz           sha512-hqJHYaQb5OptNunnyAnkHyM8aCjZ1MEIDTQu1iIbbTD/xops91NB5yq1ZK/dC2JDbVWtF23zUtl9JE2NqwT87A==
jetbrains-mono-6.0.2.tgz  sha512-ZtMKYw/1Ls+hGmccjoLraPvM+sYCSMZx5A57ULC6aQJ+ppp1QWZGbas/7rz6a9FOJb6f/FvQBf3rKf/N90eWxw==
inter-6.0.2.tgz           sha512-uAlj+iKhhJb1UCISBoaEvsUrZXHK/ku2MP63EB9jTkODXic6Huob0PSAkXhWLuGEN7Ug5lpjDtGF/T56ku3tNA==
```

To verify the local files without downloading anything, run `Get-FileHash -Algorithm SHA256 -Path *.js,*.css,*.woff2,*.LICENSE.txt | Format-List Hash,Path` in PowerShell in this directory. Compare the hexadecimal digests (case-insensitive):

```text
5b9321a4298cfeb6b34354164a1c3afc3db114569984c502b9b35d988fd58c57  inter.LICENSE.txt
6b956daf69c81a610264f0898ea5ba954398ce3459d3bf20e17cfb2ebfd67258  inter.woff2
b2fe5e8987594e9ffd1d2ca52a2f5d73eb8335243893c5d6254b5ad69269591d  jetbrains-mono.LICENSE.txt
71994b58182d2fc513ba3b7b540a23e4c9b27f75012c14c330229ee7ad0f228a  mono.woff2
ba8e6985669488981ccf40c0cefe3aba80722cb6c92de7ad628b0bd717faf2b6  xterm.css
1f991ac3b4b283ebf96e60ae23a00a52765dd3a2e46fa6fdda9f1aab032f7495  xterm.js
b569f629d00f2626a8100df2a1798210535621e42164dfd426a6fe5aac7b0ccd  xterm.LICENSE.txt
```
