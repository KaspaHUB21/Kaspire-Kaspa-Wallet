import 'dart:typed_data';

import 'genesis_zero_collection_source.dart';
import 'genesis_zero_gallery_item.dart';
import 'genesis_zero_gallery_media.dart';
import 'genesis_zero_per_mint_reveal.dart';
import 'genesis_zero_programs.dart';
import 'genesis_zero_tn10_source.dart';

/// One in-flight proof per collection across the gallery. No finality is
/// persisted: opening the gallery again derives the current selected view.
final class GenesisZeroGalleryReveal {
  GenesisZeroGalleryReveal(this.source, this.media);
  final GenesisZeroTn10Source source;
  final GenesisZeroGalleryMedia media;
  final _prefixes = <String, ({DateTime until, Future<_RevealPrefix> task})>{};
  late final _reader = GenesisZeroPerMintReveal(
    source,
    (rows) => GenesisZeroPrograms.queueReveal(
      () => GenesisZeroPrograms.verifyRevealBodies(rows),
    ),
  );
  Future<void> _collections = Future.value();
  int _revision = 0;

  void refresh() {
    _revision++;
    _prefixes.clear();
  }

  Future<GenesisZeroNftArt> resolve(
    GenesisZeroGalleryItem item,
    GenesisZeroLaunchCandidate collection,
    String owner, {
    required bool Function() current,
  }) async {
    final revision = _revision;
    bool active() => current() && revision == _revision;
    void check() {
      if (!active())
        throw const GenesisZeroRevealPending('The active NFT view changed.');
    }

    check();
    final key = collection.bindId, now = DateTime.now();
    final saved = _prefixes[key];
    final plan = saved != null && saved.until.isAfter(now)
        ? saved.task
        : () {
            final future = _collections.then((_) async {
              check();
              final compiler = GenesisZeroPrograms(source);
              final bound = await GenesisZeroPrograms.queueReveal(
                () => compiler.verifyOpen(collection, current: active),
              );
              check();
              final launch = bound.revealLaunch(collection);
              final items = await _reader.readCollection(
                launch,
                current: active,
              );
              check();
              return _RevealPrefix(launch, items);
            });
            _collections = future.then<void>((_) {}, onError: (Object _) {});
            if (_prefixes.length >= 12) _prefixes.remove(_prefixes.keys.first);
            _prefixes[key] = (
              until: now.add(const Duration(minutes: 3)),
              task: future,
            );
            return future;
          }();
    _RevealPrefix verified;
    try {
      verified = await plan;
    } catch (_) {
      if (identical(_prefixes[key]?.task, plan)) _prefixes.remove(key);
      rethrow;
    }
    check();
    final revealed = verified.items[item.slot];
    if (revealed == null) {
      throw const GenesisZeroRevealPending(
        'The mint is known. Its reveal is still waiting for a settled TN10 position.',
      );
    }
    await _reader.verifyOwnedItem(item, verified.launch, owner);
    check();
    final name = await media
        .revealedName(collection.bindId, revealed.ordinal)
        .catchError((Object _) => null);
    check();
    return GenesisZeroNftArt(revealed, name, collection.bindId, media);
  }
}

final class _RevealPrefix {
  const _RevealPrefix(this.launch, this.items);
  final GenesisZeroRevealLaunch launch;
  final Map<int, GenesisZeroRevealedItem> items;
}

final class GenesisZeroNftArt {
  const GenesisZeroNftArt(this.reveal, this.name, this.bind, this.media);
  final GenesisZeroRevealedItem reveal;
  final String? name;
  final String bind;
  final GenesisZeroGalleryMedia media;
  String get title => name ?? 'NFT #${reveal.ordinal + 1}';
  Future<Uint8List?> image({bool large = false}) =>
      media.revealedArt(bind, reveal.ordinal, largest: large);
}
