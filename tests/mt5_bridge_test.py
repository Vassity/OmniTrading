"""Unit tests for scripts/mt5-bridge.py security and validation helpers."""

import http.client
import importlib.util
import json
import pathlib
import threading
import unittest
from http.server import ThreadingHTTPServer

ROOT = pathlib.Path(__file__).resolve().parent.parent
BRIDGE_PATH = ROOT / 'scripts' / 'mt5-bridge.py'


def load_bridge_module():
    spec = importlib.util.spec_from_file_location('mt5_bridge', BRIDGE_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class MT5BridgeSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bridge = load_bridge_module()
        cls.token = cls.bridge.configure_security(
            token_override='example-test-bridge-token',
            allowed_origins={'http://127.0.0.1:8787'},
        )
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), cls.bridge.MT5BridgeHandler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _request(self, method, path, headers=None, body=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            resp = conn.getresponse()
            raw = resp.read().decode('utf-8')
            return resp.status, json.loads(raw) if raw else {}
        finally:
            conn.close()

    def test_require_env_token_fails_closed(self):
        with self.assertRaises(RuntimeError):
            self.bridge.configure_security(token_override='', require_env_token=True)
        # Restore valid test token for sibling tests
        self.bridge.configure_security(
            token_override='example-test-bridge-token',
            allowed_origins={'http://127.0.0.1:8787'},
        )

    def test_host_header_and_origin_validation(self):
        self.assertTrue(self.bridge.is_valid_host_header('127.0.0.1:8000'))
        self.assertTrue(self.bridge.is_valid_host_header('localhost:8000'))
        self.assertTrue(self.bridge.is_valid_host_header('[::1]:8000'))
        self.assertFalse(self.bridge.is_valid_host_header('localhost.evil.com'))
        self.assertFalse(self.bridge.is_valid_host_header('127.0.0.1:99999'))
        self.assertFalse(self.bridge.is_allowed_origin('https://evil.example'))

    def test_validate_order_payload_and_volume_step(self):
        parsed, err = self.bridge.validate_order_payload({
            'symbol': 'eurusd',
            'side': 'BUY',
            'volume': 0.1,
            'stopLoss': 1.08,
            'takeProfit': 1.12,
        })
        self.assertIsNone(err)
        self.assertEqual(parsed['symbol'], 'EURUSD')
        self.assertEqual(parsed['side'], 'buy')

        for bad in [
            {'symbol': '../evil', 'side': 'buy', 'volume': 0.1},
            {'symbol': 'EURUSD', 'side': 'hold', 'volume': 0.1},
            {'symbol': 'EURUSD', 'side': 'buy', 'volume': True},
            {'symbol': 'EURUSD', 'side': 'buy', 'volume': -1},
            {'symbol': 'EURUSD', 'side': 'buy', 'volume': float('nan')},
            {'symbol': 'EURUSD', 'side': 'buy', 'volume': 0.1, 'stopLoss': -5},
        ]:
            _, bad_err = self.bridge.validate_order_payload(bad)
            self.assertIsNotNone(bad_err)

        self.assertEqual(self.bridge.snap_volume_to_step(0.15, 0.01, 100.0, 0.01), 0.15)
        self.assertIsNone(self.bridge.snap_volume_to_step(0.155, 0.01, 100.0, 0.01))
        self.assertIsNone(self.bridge.snap_volume_to_step(0.001, 0.01, 100.0, 0.01))

    def test_http_auth_host_and_body_bounds(self):
        status, _ = self._request('GET', '/api/status')
        self.assertEqual(status, 401)

        status, _ = self._request('GET', '/api/status', headers={'Host': 'evil.example'})
        self.assertEqual(status, 403)

        status, _ = self._request(
            'POST',
            '/api/order',
            headers={
                'X-Omni-Bridge-Token': self.token,
                'Content-Type': 'application/json',
            },
            body='{not-json',
        )
        # Either 400 (if MT5 check occurs after body) or 503 when MT5 package is absent
        self.assertIn(status, (400, 503))

        oversized = 'x' * (self.bridge.MAX_BODY_BYTES + 10)
        status, _ = self._request(
            'POST',
            '/api/order',
            headers={
                'X-Omni-Bridge-Token': self.token,
                'Content-Type': 'application/json',
            },
            body=oversized,
        )
        self.assertIn(status, (413, 503))


if __name__ == '__main__':
    unittest.main()
