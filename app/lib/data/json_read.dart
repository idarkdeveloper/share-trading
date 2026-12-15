typedef Json = Map<String, dynamic>;

/// Safe readers: a missing or odd value is null, never an exception and never 0.
num? numAt(Object? m, String k) {
  if (m is Map) {
    final v = m[k];
    if (v is num && v.isFinite) return v;
  }
  return null;
}

String? strAt(Object? m, String k) {
  if (m is Map) {
    final v = m[k];
    if (v is String && v.trim().isNotEmpty) return v;
  }
  return null;
}

bool boolAt(Object? m, String k) => m is Map && m[k] == true;

Json? mapAt(Object? m, String k) {
  if (m is Map) {
    final v = m[k];
    if (v is Map<String, dynamic>) return v;
  }
  return null;
}

List<Json> rowsAt(Object? m, String k) {
  final v = m is Map ? m[k] : null;
  return v is List
      ? [
          for (final e in v)
            if (e is Map<String, dynamic>) e,
        ]
      : const [];
}

List<double> numsAt(Object? m, String k) {
  final v = m is Map ? m[k] : null;
  return v is List
      ? [
          for (final e in v)
            if (e is num && e.isFinite) e.toDouble(),
        ]
      : const [];
}
