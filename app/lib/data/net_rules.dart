import 'dart:io';

/// True for an address inside 100.64.0.0/10 or fd7a:115c:a1e0::/48 (Tailscale). Names are never accepted.
bool isTailnetAddress(String host) {
  final a = InternetAddress.tryParse(host);
  if (a == null) return false;
  final b = a.rawAddress;
  if (a.type == InternetAddressType.IPv4) {
    return b[0] == 100 && b[1] >= 64 && b[1] <= 127;
  }
  const prefix = [0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0];
  for (var i = 0; i < prefix.length; i++) {
    if (b[i] != prefix[i]) return false;
  }
  return true;
}

/// The only address form the app ever sends to: plain http to a Tailscale address. Everything else, https included,
/// is refused, so the device secret cannot be sent anywhere else even if a base address were wrong.
bool requestAllowed(Uri u) => u.scheme == 'http' && isTailnetAddress(u.host);
