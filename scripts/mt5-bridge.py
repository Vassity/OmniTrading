#!/usr/bin/env python3
"""
OmniTrading - Local MetaTrader 5 (MT5) Bridge Service

Connects OmniTrading to your locally installed MetaTrader 5 terminal on Windows
via the official MetaTrader 5 Python integration package.

Security:
    - Fails closed: every GET and POST endpoint requires X-Omni-Bridge-Token.
    - If OMNI_MT5_TOKEN is not set, a cryptographically random startup token is
      generated and printed once to stderr (unless --require-env-token is set).
    - Strict Host header validation and explicit Origin allowlist.
    - Request body size limits and strict order payload validation.

Requirements:
    pip install MetaTrader5

Usage:
    set OMNI_MT5_TOKEN=<strong-random-token>
    python scripts/mt5-bridge.py [--port 8000]

Copyright (c) 2026 Vassity
Licensed under the MIT License.
"""

import os
import re
import sys
import hmac
import math
import json
import secrets
import argparse
import threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

try:
    import MetaTrader5 as mt5
    MT5_AVAILABLE = True
except ImportError:
    MT5_AVAILABLE = False

MAX_BODY_BYTES = 65_536
ALLOWED_HOSTS = {'127.0.0.1', 'localhost', '::1'}
HOST_HEADER_RE = re.compile(r'^(?:\[::1\]|127\.0\.0\.1|localhost)(?::([1-9]\d{0,4}))?$', re.IGNORECASE)
SYMBOL_RE = re.compile(r'^[A-Z0-9._-]{1,24}$')
DEFAULT_ALLOWED_ORIGINS = {
    'http://127.0.0.1:8787',
    'http://localhost:8787',
    'http://[::1]:8787',
}

MT5_LOCK = threading.Lock()
BRIDGE_TOKEN = ''
ALLOWED_ORIGINS = set(DEFAULT_ALLOWED_ORIGINS)


def configure_security(token_override=None, require_env_token=False, allowed_origins=None):
    """Initialize bridge token and allowed CORS origins."""
    global BRIDGE_TOKEN, ALLOWED_ORIGINS
    env_token = (token_override if token_override is not None else os.environ.get('OMNI_MT5_TOKEN', '')).strip()
    if env_token:
        BRIDGE_TOKEN = env_token
    elif require_env_token:
        raise RuntimeError('OMNI_MT5_TOKEN must be set when --require-env-token is enabled.')
    else:
        BRIDGE_TOKEN = secrets.token_urlsafe(32)

    if allowed_origins is not None:
        ALLOWED_ORIGINS = set(allowed_origins)
    else:
        raw_origins = os.environ.get('OMNI_ALLOWED_ORIGINS', '').strip()
        if raw_origins:
            ALLOWED_ORIGINS = {o.strip().rstrip('/') for o in raw_origins.split(',') if o.strip()}
        else:
            ALLOWED_ORIGINS = set(DEFAULT_ALLOWED_ORIGINS)
    return BRIDGE_TOKEN


def is_valid_host_header(host_header):
    host = (host_header or '').strip()
    match = HOST_HEADER_RE.match(host)
    if not match:
        return False
    port_str = match.group(1)
    if port_str is not None:
        port = int(port_str)
        if port < 1 or port > 65535:
            return False
    return True


def is_allowed_origin(origin):
    if not origin:
        return True
    normalized = origin.strip().rstrip('/')
    return normalized in ALLOWED_ORIGINS


def pick_filling_mode(symbol_info):
    """Pick a filling mode supported by the MT5 symbol."""
    flags = int(getattr(symbol_info, 'filling_mode', 0) or 0)
    # SYMBOL_FILLING_FOK = 1, SYMBOL_FILLING_IOC = 2
    if flags & 2:
        return mt5.ORDER_FILLING_IOC
    if flags & 1:
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_RETURN


def snap_volume_to_step(volume, vol_min, vol_max, vol_step):
    if not math.isfinite(volume) or volume <= 0:
        return None
    if vol_min > 0 and volume < vol_min - 1e-12:
        return None
    if vol_max > 0 and volume > vol_max + 1e-12:
        return None
    if vol_step > 0:
        steps = round((volume - vol_min) / vol_step)
        snapped = vol_min + steps * vol_step
        if abs(snapped - volume) > max(1e-8, vol_step * 1e-4):
            return None
        decimals = len(str(vol_step).split('.')[1]) if '.' in str(vol_step) else 0
        return round(snapped, decimals)
    return volume


def validate_order_payload(payload):
    """Validate incoming order JSON before calling MT5."""
    if not isinstance(payload, dict):
        return None, 'Order payload must be a JSON object.'

    raw_symbol = payload.get('symbol')
    if not isinstance(raw_symbol, str) or not raw_symbol.strip():
        return None, 'Missing or invalid symbol.'
    symbol = raw_symbol.strip().upper()
    if not SYMBOL_RE.match(symbol):
        return None, 'Symbol contains disallowed characters.'

    raw_side = payload.get('side')
    if not isinstance(raw_side, str):
        return None, 'Missing or invalid side (must be "buy" or "sell").'
    side = raw_side.strip().lower()
    if side not in ('buy', 'sell'):
        return None, 'Side must be strictly "buy" or "sell".'

    raw_volume = payload.get('volume')
    if isinstance(raw_volume, bool) or raw_volume is None:
        return None, 'Missing or invalid volume.'
    try:
        volume = float(raw_volume)
    except (TypeError, ValueError):
        return None, 'Volume must be a finite number.'
    if not math.isfinite(volume) or volume <= 0:
        return None, 'Volume must be a finite number greater than 0.'

    sl = None
    if payload.get('stopLoss') is not None:
        if isinstance(payload.get('stopLoss'), bool):
            return None, 'stopLoss must be numeric.'
        try:
            sl = float(payload['stopLoss'])
        except (TypeError, ValueError):
            return None, 'stopLoss must be a finite number.'
        if not math.isfinite(sl) or sl <= 0:
            return None, 'stopLoss must be greater than 0.'

    tp = None
    if payload.get('takeProfit') is not None:
        if isinstance(payload.get('takeProfit'), bool):
            return None, 'takeProfit must be numeric.'
        try:
            tp = float(payload['takeProfit'])
        except (TypeError, ValueError):
            return None, 'takeProfit must be a finite number.'
        if not math.isfinite(tp) or tp <= 0:
            return None, 'takeProfit must be greater than 0.'

    return {'symbol': symbol, 'side': side, 'volume': volume, 'sl': sl, 'tp': tp}, None


class MT5BridgeHandler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, format_str, *args):
        # Avoid logging raw query strings or headers that could carry tokens
        sys.stderr.write(f"[mt5-bridge] {self.address_string()} - {format_str % args}\n")

    def send_cors_headers(self):
        origin = (self.headers.get('Origin') or '').strip().rstrip('/')
        if origin and is_allowed_origin(origin):
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Vary', 'Origin')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, X-Omni-Session, X-Omni-Bridge-Token')

    def check_security(self):
        if not is_valid_host_header(self.headers.get('Host')):
            self.send_json(403, {'error': 'Forbidden: Invalid Host header'})
            return False
        origin = self.headers.get('Origin') or ''
        if origin and not is_allowed_origin(origin):
            self.send_json(403, {'error': 'Forbidden: Cross-origin request rejected'})
            return False
        if not BRIDGE_TOKEN:
            self.send_json(401, {'error': 'Unauthorized: Bridge token is not configured'})
            return False
        provided = (self.headers.get('X-Omni-Bridge-Token') or '').strip()
        if not provided or not hmac.compare_digest(provided, BRIDGE_TOKEN):
            self.send_json(401, {'error': 'Unauthorized: Invalid X-Omni-Bridge-Token'})
            return False
        return True

    def do_OPTIONS(self):
        if not is_valid_host_header(self.headers.get('Host')) or not is_allowed_origin(self.headers.get('Origin') or ''):
            self.send_response(403)
            self.end_headers()
            return
        self.send_response(200)
        self.send_cors_headers()
        self.end_headers()

    def send_json(self, status_code, data):
        payload = json.dumps(data).encode('utf-8')
        self.send_response(status_code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-store')
        self.send_cors_headers()
        self.end_headers()
        self.wfile.write(payload)

    def read_json_body(self):
        raw_len = self.headers.get('Content-Length')
        if raw_len is None:
            return None, (400, 'Missing Content-Length header.')
        try:
            content_len = int(raw_len)
        except ValueError:
            return None, (400, 'Invalid Content-Length header.')
        if content_len < 0 or content_len > MAX_BODY_BYTES:
            return None, (413 if content_len > MAX_BODY_BYTES else 400, 'Invalid request body size.')
        if content_len == 0:
            return None, (400, 'Empty request body.')
        raw_bytes = self.rfile.read(content_len)
        try:
            text = raw_bytes.decode('utf-8')
        except UnicodeDecodeError:
            return None, (400, 'Request body must be valid UTF-8.')
        try:
            return json.loads(text), None
        except json.JSONDecodeError:
            return None, (400, 'Invalid JSON body.')

    def do_GET(self):
        if not self.check_security():
            return
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if not MT5_AVAILABLE:
            self.send_json(503, {
                'error': 'MetaTrader5 Python library is not installed. Run: pip install MetaTrader5',
                'connected': False,
            })
            return

        if path == '/api/status':
            with MT5_LOCK:
                terminal_info = mt5.terminal_info()
                account_info = mt5.account_info()
            self.send_json(200, {
                'connected': bool(terminal_info and terminal_info.connected),
                'terminal': {
                    'name': getattr(terminal_info, 'name', None),
                    'build': getattr(terminal_info, 'build', None),
                    'connected': bool(getattr(terminal_info, 'connected', False)),
                } if terminal_info else None,
                'account': {
                    'currency': getattr(account_info, 'currency', None),
                    'balance': getattr(account_info, 'balance', None),
                    'equity': getattr(account_info, 'equity', None),
                    'leverage': getattr(account_info, 'leverage', None),
                    'trade_mode': getattr(account_info, 'trade_mode', None),
                } if account_info else None,
            })
            return

        if path == '/api/positions':
            with MT5_LOCK:
                positions = mt5.positions_get()
            if positions is None:
                self.send_json(200, {'positions': []})
                return
            formatted = [
                {
                    'ticket': p.ticket,
                    'symbol': p.symbol,
                    'type': p.type,
                    'volume': p.volume,
                    'price_open': p.price_open,
                    'price_current': p.price_current,
                    'sl': p.sl,
                    'tp': p.tp,
                    'profit': p.profit,
                    'time': p.time,
                }
                for p in positions
            ]
            self.send_json(200, {'positions': formatted})
            return

        if path == '/api/quote':
            raw_symbol = query.get('symbol', [''])[0].strip().upper()
            if not raw_symbol or not SYMBOL_RE.match(raw_symbol):
                self.send_json(400, {'error': 'Valid symbol query parameter is required.'})
                return
            with MT5_LOCK:
                tick = mt5.symbol_info_tick(raw_symbol)
            if tick is None:
                self.send_json(404, {'error': f'Symbol {raw_symbol} not found or no quote available'})
                return
            self.send_json(200, {
                'symbol': raw_symbol,
                'bid': tick.bid,
                'ask': tick.ask,
                'last': tick.last,
                'volume': tick.volume,
                'time': int(tick.time_msc),
            })
            return

        self.send_json(404, {'error': 'Endpoint not found'})

    def do_POST(self):
        if not self.check_security():
            return
        parsed = urlparse(self.path)
        path = parsed.path

        if path != '/api/order':
            self.send_json(404, {'error': 'Endpoint not found'})
            return

        if not MT5_AVAILABLE:
            self.send_json(503, {'error': 'MetaTrader5 library not installed'})
            return

        payload, err = self.read_json_body()
        if err is not None:
            self.send_json(err[0], {'success': False, 'error': err[1]})
            return

        validated, val_err = validate_order_payload(payload)
        if val_err is not None:
            self.send_json(400, {'success': False, 'error': val_err})
            return

        symbol = validated['symbol']
        side = validated['side']
        req_volume = validated['volume']
        sl = validated['sl']
        tp = validated['tp']

        with MT5_LOCK:
            info = mt5.symbol_info(symbol)
            if info is None:
                self.send_json(400, {'success': False, 'error': f'Unknown MT5 symbol: {symbol}'})
                return
            if not getattr(info, 'visible', True):
                if not mt5.symbol_select(symbol, True):
                    self.send_json(400, {'success': False, 'error': f'Failed to enable symbol {symbol} in Market Watch'})
                    return

            snapped_vol = snap_volume_to_step(
                req_volume,
                float(getattr(info, 'volume_min', 0) or 0),
                float(getattr(info, 'volume_max', 0) or 0),
                float(getattr(info, 'volume_step', 0) or 0),
            )
            if snapped_vol is None:
                self.send_json(400, {
                    'success': False,
                    'error': f'Volume {req_volume} violates {symbol} min/max/step limits.',
                })
                return

            tick = mt5.symbol_info_tick(symbol)
            if not tick:
                self.send_json(400, {'success': False, 'error': f'Cannot get tick for symbol {symbol}'})
                return

            price = tick.ask if side == 'buy' else tick.bid
            point = float(getattr(info, 'point', 0) or 0)
            stops_level = float(getattr(info, 'trade_stops_level', 0) or 0) * point

            if sl is not None:
                if side == 'buy' and sl >= price - stops_level:
                    self.send_json(400, {'success': False, 'error': 'BUY stopLoss must be below current price minus stops level.'})
                    return
                if side == 'sell' and sl <= price + stops_level:
                    self.send_json(400, {'success': False, 'error': 'SELL stopLoss must be above current price plus stops level.'})
                    return
            if tp is not None:
                if side == 'buy' and tp <= price + stops_level:
                    self.send_json(400, {'success': False, 'error': 'BUY takeProfit must be above current price plus stops level.'})
                    return
                if side == 'sell' and tp >= price - stops_level:
                    self.send_json(400, {'success': False, 'error': 'SELL takeProfit must be below current price minus stops level.'})
                    return

            order_type = mt5.ORDER_TYPE_BUY if side == 'buy' else mt5.ORDER_TYPE_SELL
            req = {
                'action': mt5.TRADE_ACTION_DEAL,
                'symbol': symbol,
                'volume': snapped_vol,
                'type': order_type,
                'price': price,
                'deviation': 20,
                'magic': 202601,
                'comment': 'OmniTrading execution',
                'type_time': mt5.ORDER_TIME_GTC,
                'type_filling': pick_filling_mode(info),
            }
            if sl is not None:
                req['sl'] = sl
            if tp is not None:
                req['tp'] = tp

            result = mt5.order_send(req)

        if result and result.retcode == mt5.TRADE_RETCODE_DONE:
            self.send_json(200, {
                'success': True,
                'orderId': str(result.order),
                'executionPrice': result.price,
                'filledVolume': result.volume,
            })
        else:
            retcode = result.retcode if result else 'UNKNOWN'
            comment = result.comment if result else 'No response from terminal'
            self.send_json(400, {
                'success': False,
                'error': f'MT5 order rejected [{retcode}]: {comment}',
            })


def run(port=8000, require_env_token=False):
    had_env_token = bool(os.environ.get('OMNI_MT5_TOKEN', '').strip())
    token = configure_security(require_env_token=require_env_token)
    if not had_env_token:
        sys.stderr.write('[mt5-bridge] OMNI_MT5_TOKEN not set; generated ephemeral startup token:\n')
        sys.stderr.write(f'[mt5-bridge]   X-Omni-Bridge-Token: {token}\n')

    if not MT5_AVAILABLE:
        print("[mt5-bridge] WARNING: 'MetaTrader5' Python package not found.")
        print("[mt5-bridge] Install it on Windows with: pip install MetaTrader5")
    else:
        print("[mt5-bridge] Initializing MetaTrader5 terminal connection...")
        if not mt5.initialize():
            print(f"[mt5-bridge] mt5.initialize() failed, error code = {mt5.last_error()}")
            print("[mt5-bridge] Ensure MetaTrader 5 terminal is installed and logged in.")
        else:
            info = mt5.terminal_info()
            print(f"[mt5-bridge] Connected to MetaTrader 5: {info.name} (build {info.build})")

    server_address = ('127.0.0.1', port)
    httpd = ThreadingHTTPServer(server_address, MT5BridgeHandler)
    print(f"[mt5-bridge] Local MT5 Bridge listening on http://127.0.0.1:{port}")
    print("[mt5-bridge] Allowed CORS origins:", ', '.join(sorted(ALLOWED_ORIGINS)))
    print("[mt5-bridge] Press Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[mt5-bridge] Stopping bridge...")
        if MT5_AVAILABLE:
            mt5.shutdown()
        httpd.server_close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='OmniTrading MetaTrader 5 Local Bridge')
    parser.add_argument('--port', type=int, default=8000, help='Port to listen on (default 8000)')
    parser.add_argument('--require-env-token', action='store_true', help='Refuse to start if OMNI_MT5_TOKEN is unset')
    args = parser.parse_args()
    run(port=args.port, require_env_token=args.require_env_token)
