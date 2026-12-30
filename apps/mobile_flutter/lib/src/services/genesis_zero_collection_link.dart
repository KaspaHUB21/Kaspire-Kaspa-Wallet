/// Only recognize canonical collection routes. Never fetch the URL itself.
abstract final class GenesisZeroCollectionLink {
  static const host = 'kasgenesiszero.com';
  static final _fragment = RegExp(r'^col/([0-9a-fA-F]{64})$');

  static String? parse(String text) {
    final trimmed = text.trim();
    if (trimmed.length > 200 || trimmed.contains(RegExp(r'\s'))) return null;
    final uri = Uri.tryParse(trimmed);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host != host ||
        uri.userInfo.isNotEmpty ||
        uri.port != 443 ||
        uri.hasQuery ||
        (uri.path.isNotEmpty && uri.path != '/')) {
      return null;
    }
    return _fragment.firstMatch(uri.fragment)?[1]?.toLowerCase();
  }
}
