## Summary

- What changed and why?

## Verification

- [ ] `node scripts/patch-vela.cjs && node scripts/patch-vela.cjs` passed
- [ ] `npm run build` succeeded
- [ ] `npm test` passed (offline-safe, zero writes to user config)
- [ ] `python3 -m py_compile scripts/mt5-bridge.py && python3 -m unittest tests/mt5_bridge_test.py` passed (if touching MT5 bridge)
- [ ] No credentials, API keys, personal paths, or `custom-indicators/` files committed
- [ ] Vela attribution mark and NOTICE remain intact
