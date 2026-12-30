I ran `npm run typecheck`, `npm run build`, and `npm run test:slice` on your Step 03 build.
`npm run build` and all 33 checks of `npm run test:slice` passed, but `npm run typecheck` failed with:

```
src/render/fx.ts(117,10): error TS2552: Cannot find name 'tmpC'. Did you mean 'tmp'?
src/render/fx.ts(117,42): error TS2552: Cannot find name 'tmpB'. Did you mean 'tmp'?
src/render/fx.ts(118,17): error TS2552: Cannot find name 'tmpB'. Did you mean 'tmp'?
```

Please fix this bug in `src/render/fx.ts`, then run `npm run typecheck`, `npm run build`, and `npm run test:slice` to confirm all three exit 0 cleanly.