import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../kaspa_address.dart';
import '../services/genesis_zero_catalog_index.dart';
import '../services/genesis_zero_collection_source.dart';
import '../services/genesis_zero_gallery_item.dart';
import '../services/genesis_zero_gallery_media.dart';
import '../services/genesis_zero_gallery_receipts.dart';
import '../services/genesis_zero_gallery_reveal.dart';
import '../services/genesis_zero_market_checkout.dart';
import '../services/genesis_zero_mint_availability.dart';
import '../services/genesis_zero_per_mint_reveal.dart';
import '../services/genesis_zero_tn10_source.dart';
import '../services/ots_tn10_rpc.dart';
import '../widgets/genesis_zero_mint_status.dart';
import '../widgets/hub21_material.dart';
import 'genesis_zero_market_checkout_screen.dart';

class GenesisZeroGallery extends StatefulWidget {
  const GenesisZeroGallery({
    super.key,
    required this.source,
    required this.sender,
    required this.current,
    required this.onCollection,
    required this.onMarket,
  });
  final GenesisZeroTn10Source source;
  final String? sender;
  final bool Function() current;
  final void Function(GenesisZeroLaunchCandidate) onCollection;
  final VoidCallback onMarket;

  @override
  State<GenesisZeroGallery> createState() => _GenesisZeroGalleryState();
}

class _GenesisZeroGalleryState extends State<GenesisZeroGallery> {
  late final _media = GenesisZeroGalleryMedia(widget.source);
  late final _reveal = GenesisZeroGalleryReveal(widget.source, _media);
  final _revealed = <String, Future<GenesisZeroNftArt>>{};
  late final _lookup = GenesisZeroCollectionSource(widget.source);
  final _catalogIndex = const GenesisZeroCatalogIndex();
  final _catalog = GenesisZeroCatalogItems<GenesisZeroLaunchCandidate>();
  late final _mintAvailability = GenesisZeroMintAvailabilityReader(
    widget.source,
  );
  final _collections = <String, GenesisZeroLaunchCandidate>{};
  final _catalogSeen = <String>{};
  final _retry = <String>{};
  final _locators = <String, GenesisZeroGalleryItem>{};
  final _owned = <String, GenesisZeroGalleryItem>{};
  final _savedBinds = <String, String?>{};
  final _cachedReceipts = <String>{};
  final _finds = <String, Future<GenesisZeroLaunchCandidate?>>{};
  final _catalogCursors = <String?, int>{
    for (final inbox in GenesisZeroCatalogIndex.inboxes) inbox: 0,
    null: 0,
  };
  bool get _hasArchive => _catalogCursors.isNotEmpty;
  int? _ownerNext = 0, _makerNext = 0;
  bool _catalogBusy = false,
      _walletBusy = false,
      _walletStarted = false,
      _inventory = false;
  String _search = '';
  String? _catalogWarning, _walletWarning;
  int _catalogPages = 0, _walletPages = 0;
  bool get _active => mounted && widget.current();
  bool _matches(GenesisZeroLaunchCandidate col) =>
      _search.isEmpty ||
      col.declaredName.toLowerCase().contains(_search) ||
      col.collectionId.contains(_search);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_active) _browse();
    });
  }

  Future<void> _browse({bool refresh = false, bool more = false}) async {
    if (!_active || _catalogBusy) return;
    setState(() {
      _catalogWarning = null;
      if (more && _catalog.matching(_matches).length >= _catalog.desired) {
        _catalog.more();
      }
      if (refresh) {
        _catalogCursors
          ..clear()
          ..addEntries(
            GenesisZeroCatalogIndex.inboxes.map((inbox) => MapEntry(inbox, 0)),
          )
          ..[null] = 0;
        _catalogSeen.clear();
        _catalogPages = 0;
        _mintAvailability.clear();
      }
    });
    final first = _catalog.total == 0;
    if (!first &&
        !refresh &&
        _catalog.matching(_matches).length >= _catalog.desired)
      return;
    setState(() => _catalogBusy = true);

    Future<void> readIds(Iterable<String> ids) async {
      final queue = ids.where(_catalogSeen.add).toList();
      for (var i = 0; i < queue.length; i += 4) {
        if (!_active) return;
        final results = await Future.wait(
          queue.skip(i).take(4).map((id) async {
            try {
              return await _lookup.lookup(id);
            } on FormatException catch (err) {
              if (err.message.contains('unavailable') ||
                  err.message.contains('incomplete transaction')) {
                _retry.add(id);
              }
            } catch (_) {
              _retry.add(id);
            }
            return null;
          }),
        );
        if (!_active) return;
        setState(() {
          for (final candidate
              in results.whereType<GenesisZeroLaunchCandidate>()) {
            _collections[candidate.collectionId] = candidate;
            _catalog.add(candidate.collectionId, candidate);
          }
        });
      }
    }

    try {
      final retry = _retry.toList();
      _retry.clear();
      _catalogSeen.removeAll(retry);
      await readIds([
        if (first || refresh) ...GenesisZeroTn10Source.catalogAnchors,
        ...retry,
      ]);
      // Older publications may be separated by thousands of asset-upload
      // transactions. Scan beyond the first match; keep our place on a budget.
      final budget = first || refresh ? 1 : 16;
      final elapsed = Stopwatch()..start();
      final failedSources = <String?>{};
      for (var step = 0; step < budget && _active; step++) {
        if (step > 0 &&
            (_catalog.matching(_matches).length >= _catalog.desired ||
                elapsed.elapsed >= const Duration(seconds: 22))) {
          break;
        }
        final sources = _catalogCursors.entries
            .where((entry) => !failedSources.contains(entry.key))
            .toList();
        if (sources.isEmpty) break;
        final found = <String>{};
        for (var i = 0; i < sources.length && _active; i += 3) {
          final pages = await Future.wait(
            sources.skip(i).take(3).map((entry) async {
              try {
                return (
                  entry.key,
                  await _catalogIndex.page(
                    before: entry.value,
                    inbox: entry.key,
                  ),
                );
              } catch (_) {
                return (entry.key, null);
              }
            }),
          );
          if (!_active) return;
          setState(() {
            for (final (source, page) in pages) {
              if (page == null) {
                failedSources.add(source);
                continue;
              }
              _catalogPages++;
              final next = page.next;
              if (next == null) {
                _catalogCursors.remove(source);
              } else {
                _catalogCursors[source] = next;
              }
              found.addAll(page.ids);
            }
          });
        }
        await readIds(found);
      }
      if (_active && (_retry.isNotEmpty || failedSources.isNotEmpty)) {
        _catalogWarning = 'Some publications could not be loaded yet. Known collections are kept.';
      }
    } catch (_) {
      if (_active) _catalogWarning = 'The TN10 catalog is temporarily unavailable. Loaded collections are kept.';
    } finally {
      if (_active) setState(() => _catalogBusy = false);
    }
  }

  Future<void> _inventoryPage({bool refresh = false}) async {
    final wallet = widget.sender;
    if (!_active || wallet == null || _walletBusy) return;
    setState(() {
      _walletBusy = true;
      _walletStarted = true;
      _walletWarning = null;
      if (refresh) {
        _reveal.refresh();
        _revealed.clear();
        _ownerNext = 0;
        _makerNext = 0;
        _walletPages = 0;
      }
    });
    try {
      final owner = kaspaOwnerIdFromAddress(wallet);
      var sourceFailed = false;
      void add(Map tx) {
        for (final item in GenesisZeroGalleryItem.inTransaction(tx, owner)) {
          if (_locators.length < 320 || _locators.containsKey(item.key))
            _locators[item.key] = item;
        }
      }

      Future<void> history(bool own) async {
        var next = own ? _ownerNext : _makerNext;
        try {
          for (var i = 0; i < 5 && next != null && _active; i++) {
            final page = await widget.source.readGalleryPage(
              wallet: own ? wallet : null,
              before: next,
              limit: own ? 32 : 25,
            );
            if (!_active) return;
            _walletPages++;
            for (final row in page.rows) {
              add(row);
            }
            next = page.next;
            if (own) {
              _ownerNext = next;
            } else {
              _makerNext = next;
            }
            if (page.incomplete) sourceFailed = true;
            setState(() {});
          }
        } catch (_) {
          sourceFailed = true;
        }
      }

      Future<void> receipts() async {
        try {
          final known = await GenesisZeroGalleryReceipts(wallet).load();
          if (!_active) return;
          final ids = known.keys
              .where((id) => !_cachedReceipts.contains(id))
              .toList()
              .reversed
              .toList();
          _savedBinds.addAll(known);
          for (var i = 0; i < ids.length && i < 24 && _active; i += 3) {
            await Future.wait(
              ids.skip(i).take(3).map((id) async {
                try {
                  final tx = await widget.source.readTransaction(id);
                  if (_active) {
                    add(tx);
                    _cachedReceipts.add(id);
                  }
                } catch (_) {
                  sourceFailed = true;
                }
              }),
            );
          }
          if (ids.length > 24) sourceFailed = true;
        } catch (_) {
          sourceFailed = true;
        }
      }

      await Future.wait([history(true), history(false), receipts()]);
      if (!_active) return;
      if (_locators.isNotEmpty) {
        final node = await OtsTn10Rpc.connect();
        try {
          await node.requireSynced();
          final list = _locators.values.toList().reversed.toList();
          for (var i = 0; i < list.length && _active; i += 24) {
            final batch = list.skip(i).take(24).toList();
            try {
              final rows = await node.loadCandidateUtxos(
                batch.map((c) => c.address).toSet(),
              );
              if (!_active) return;
              if (rows is! List || rows.length > 1000)
                throw const FormatException('Incomplete TN10 view.');
              setState(() {
                for (final item in batch) {
                  if (rows.whereType<Map>().where(item.matchesLive).length ==
                      1) {
                    _owned[item.key] = item;
                  } else {
                    _owned.remove(item.key);
                  }
                }
              });
            } catch (_) {
              sourceFailed = true;
            }
          }
        } finally {
          await node.close();
        }
      }
      if (_active && sourceFailed) {
        _walletWarning = 'Some TN10 reads did not finish. Last verified items are kept; this is not a complete balance.';
      }
      if (_active && _locators.length >= 320) {
        _walletWarning =
            'The mobile search limit was reached. More NFTs may exist.';
      }
    } catch (_) {
      if (_active) _walletWarning = 'The TN10 node could not verify ownership. Last verified items are kept.';
    } finally {
      if (_active) setState(() => _walletBusy = false);
    }
  }

  Future<GenesisZeroLaunchCandidate?> _collectionFor(
    GenesisZeroGalleryItem item,
  ) async {
    final cached = _collections[item.collection];
    if (cached != null) return cached;
    final memo = _finds[item.collection];
    if (memo != null) return memo;
    final f = () async {
      try {
        final id = _savedBinds[item.txid];
        final result = id != null
            ? await _lookup.lookup(id, expectedCollection: item.collection)
            : await _lookup.lookupCollection(
                item.collection,
                check: () {
                  if (!_active) throw StateError('The wallet changed.');
                },
              );
        if (_active) setState(() => _collections[result.collectionId] = result);
        return result;
      } catch (_) {
        return null;
      }
    }();
    _finds[item.collection] = f;
    final result = await f;
    if (result == null) _finds.remove(item.collection);
    return result;
  }

  Future<GenesisZeroNftArt> _resolveArt(GenesisZeroGalleryItem item) =>
      _revealed.putIfAbsent(item.key, () async {
        final collection = await _collectionFor(item);
        if (!_active || collection == null || widget.sender == null) {
          throw const GenesisZeroRevealPending(
            'Waiting for this NFT’s collection publication.',
          );
        }
        return _reveal.resolve(
          item,
          collection,
          kaspaOwnerIdFromAddress(widget.sender!),
          current: () => _active && _owned.containsKey(item.key),
        );
      });

  Future<void> _item(GenesisZeroGalleryItem item) async {
    final candidate = _collectionFor(item);
    final art = _resolveArt(item);
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheet) => FutureBuilder<GenesisZeroLaunchCandidate?>(
        future: candidate,
        builder: (context, state) {
          final collection = state.data;
          return SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  FutureBuilder<GenesisZeroNftArt>(
                    future: art,
                    builder: (_, state) {
                      final revealed = state.data;
                      if (revealed == null) {
                        final error = state.error;
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (state.connectionState != ConnectionState.done)
                              const LinearProgressIndicator(),
                            const SizedBox(height: 8),
                            Text(
                              state.connectionState != ConnectionState.done
                                  ? 'Checking Per-Mint-Reveal on TN10…'
                                  : error is GenesisZeroRevealPending
                                  ? error.message
                                  : 'Reveal data is unavailable. Refresh My NFTs to try again.',
                            ),
                          ],
                        );
                      }
                      final proof = revealed.reveal;
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          _GenesisZeroArtwork(art: revealed, large: true),
                          const SizedBox(height: 8),
                          Text(
                            revealed.title,
                            style: Theme.of(context).textTheme.headlineSmall,
                          ),
                          Text(
                            'Catalog item #${proof.ordinal + 1} · Mint order #${proof.rank + 1}',
                          ),
                          if (proof.archive)
                            const Text(
                              'Historical reveal · checked against TN10 archive.',
                            ),
                          if (proof.provisional)
                            const Text(
                              'Rank based on current mint-lane tips. It is not marked final.',
                            ),
                        ],
                      );
                    },
                  ),
                  const SizedBox(height: 12),
                  Text(
                    'NFT slot #${item.slot + 1}',
                    style: Theme.of(context).textTheme.headlineSmall,
                  ),
                  Text(collection?.declaredName ?? 'Genesis Zero · TN10'),
                  if (state.connectionState != ConnectionState.done)
                    const LinearProgressIndicator(),
                  if (state.connectionState == ConnectionState.done &&
                      collection == null)
                    const Text(
                      'The NFT output is known. Its collection publication is not available yet.',
                    ),
                  const SizedBox(height: 12),
                  OutlinedButton.icon(
                    onPressed: () =>
                        Clipboard.setData(ClipboardData(text: item.txid)),
                    icon: const Icon(Icons.copy_rounded),
                    label: const Text('Copy NFT transaction ID'),
                  ),
                  if (collection != null &&
                      widget.sender != null &&
                      _owned.containsKey(item.key) &&
                      _walletWarning == null)
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        for (final action in [
                          GenesisZeroAction.transfer,
                          GenesisZeroAction.list,
                        ])
                          FilledButton.tonal(
                            onPressed: () {
                              Navigator.of(sheet).pop();
                              if (!_active) return;
                              unawaited(
                                Navigator.of(this.context)
                                    .push(
                                      MaterialPageRoute<void>(
                                        builder: (_) =>
                                            GenesisZeroMarketCheckoutScreen(
                                              sender: widget.sender!,
                                              source: widget.source,
                                              walletCurrent: widget.current,
                                              suggested: action,
                                              bindId: collection.bindId,
                                              collectionName:
                                                  collection.declaredName,
                                              itemId: item.txid,
                                              itemIndex: item.index,
                                              collectionId:
                                                  collection.collectionId,
                                            ),
                                      ),
                                    )
                                    .whenComplete(() {
                                      if (_active)
                                        _inventoryPage(refresh: true);
                                    }),
                              );
                            },
                            child: Text(action.label),
                          ),
                      ],
                    ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final cards = _catalog.visible(_matches);
    final cachedMore = _catalog.matching(_matches).length > cards.length;
    final items = _owned.values.toList().reversed.toList();
    final busy = _inventory ? _walletBusy : _catalogBusy;
    final available = _inventory ? items.length : cards.length;
    return Scaffold(
      appBar: AppBar(
        title: const Text('Genesis Zero · TN10'),
        actions: [
          IconButton(
            tooltip: 'Advanced & market',
            onPressed: widget.onMarket,
            icon: const Icon(Icons.storefront_outlined),
          ),
          IconButton(
            tooltip: 'Refresh',
            onPressed: busy
                ? null
                : () {
                    if (_inventory) {
                      _inventoryPage(refresh: true);
                    } else {
                      _browse(refresh: true);
                    }
                  },
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 6),
              child: SegmentedButton<bool>(
                segments: const [
                  ButtonSegment(
                    value: false,
                    label: Text('Explore'),
                    icon: Icon(Icons.explore_outlined),
                  ),
                  ButtonSegment(
                    value: true,
                    label: Text('My NFTs'),
                    icon: Icon(Icons.collections_outlined),
                  ),
                ],
                selected: {_inventory},
                onSelectionChanged: (v) {
                  setState(() => _inventory = v.single);
                  if (_inventory && !_walletStarted) _inventoryPage();
                },
              ),
            ),
            if (!_inventory)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
                child: TextField(
                  decoration: const InputDecoration(
                    prefixIcon: Icon(Icons.search),
                    labelText: 'Search loaded collections',
                  ),
                  onChanged: (value) =>
                      setState(() => _search = value.trim().toLowerCase()),
                ),
              ),
            if (busy) const LinearProgressIndicator(),
            Expanded(
              child: RefreshIndicator(
                onRefresh: () => _inventory
                    ? _inventoryPage(refresh: true)
                    : _browse(refresh: true),
                child: ListView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  padding: const EdgeInsets.fromLTRB(16, 7, 16, 28),
                  itemCount: available + 2,
                  itemBuilder: (context, index) {
                    if (index == 0) {
                      final warning = _inventory
                          ? _walletWarning
                          : _catalogWarning;
                      final caption = _inventory
                          ? (widget.sender == null
                                ? 'Connect a TN10 wallet to check your NFTs.'
                                : '${items.length} live NFT outputs verified · $_walletPages history pages checked')
                          : 'Showing ${cards.length} of ${_catalog.total} collections found on TN10';
                      return Hub21Readable(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 10),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                caption,
                                style: Theme.of(context).textTheme.titleSmall,
                              ),
                              if (!_inventory)
                                const Text(
                                  'Experimental on Testnet 10. Some collections, mint types, marketplace actions and NFT reveals may be unavailable.',
                                ),
                              if (!_inventory && _hasArchive)
                                Text(
                                  busy
                                      ? 'Checking TN10 archive · $_catalogPages pages scanned'
                                      : 'Earlier publications may still be missing.',
                                ),
                              if (warning != null)
                                Text(
                                  warning,
                                  style: TextStyle(color: colors.error),
                                ),
                              if (!busy && available == 0)
                                Text(
                                  _inventory
                                      ? 'No live NFTs found in the history checked. Older or not yet indexed items may be missing.'
                                      : _hasArchive || _retry.isNotEmpty
                                      ? 'No matching collection found yet. Continue searching the archive.'
                                      : 'No matching collection in the available catalog.',
                                ),
                            ],
                          ),
                        ),
                      );
                    }
                    if (index == available + 1) {
                      final next = _inventory
                          ? widget.sender != null &&
                                (_ownerNext != null ||
                                    _makerNext != null ||
                                    _walletWarning != null)
                          : cachedMore || _hasArchive || _retry.isNotEmpty;
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (next)
                            OutlinedButton.icon(
                              onPressed: busy
                                  ? null
                                  : () {
                                      if (_inventory) {
                                        _inventoryPage();
                                      } else {
                                        _browse(more: true);
                                      }
                                    },
                              icon: const Icon(Icons.expand_more_rounded),
                              label: Text(
                                _inventory
                                    ? 'Search older NFT activity'
                                    : busy
                                    ? 'Finding more collections…'
                                    : _catalog.matching(_matches).length <
                                          _catalog.desired
                                    ? 'Continue catalog search'
                                    : 'Load next 4 collections',
                              ),
                            ),
                          if (!_inventory)
                            TextButton(
                              onPressed: widget.onMarket,
                              child: const Text(
                                'Marketplace, collection link or transaction ID',
                              ),
                            ),
                        ],
                      );
                    }
                    if (_inventory) {
                      final item = items[index - 1],
                          collection = _collections[item.collection];
                      return FutureBuilder<GenesisZeroNftArt>(
                        key: ValueKey(item.key),
                        future: _resolveArt(item),
                        builder: (context, snapshot) {
                          final art = snapshot.data;
                          final title =
                              collection?.declaredName ??
                              'Collection ${item.collection.substring(0, 10)}…';
                          final label = art != null
                              ? 'Mint slot #${item.slot + 1}'
                              : snapshot.connectionState == ConnectionState.done
                              ? 'Reveal pending'
                              : 'Checking reveal…';
                          return Card(
                            child: ListTile(
                              leading: SizedBox(
                                width: 54,
                                height: 54,
                                child: art == null
                                    ? const Icon(Icons.token_outlined)
                                    : _GenesisZeroArtwork(
                                        art: art,
                                        large: false,
                                      ),
                              ),
                              title: Text(
                                art?.title ?? 'NFT slot #${item.slot + 1}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                              subtitle: Text(
                                '$title · $label',
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                              trailing: const Icon(Icons.chevron_right),
                              onTap: () => _item(item),
                            ),
                          );
                        },
                      );
                    }
                    final col = cards[index - 1];
                    return Card(
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () => widget.onCollection(col),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 100,
                              height: 100,
                              child: GenesisZeroCover(
                                media: _media,
                                bind: col.bindId,
                                thumb: true,
                              ),
                            ),
                            Expanded(
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 14,
                                  vertical: 10,
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      col.declaredName,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleMedium,
                                    ),
                                    const SizedBox(height: 5),
                                    Text(
                                      '${col.declaredCapacity} declared slots · TN10',
                                    ),
                                    const SizedBox(height: 4),
                                    GenesisZeroMintStatus(
                                      collection: col,
                                      availability: _mintAvailability,
                                      current: () => _active,
                                      compact: true,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                            const Padding(
                              padding: EdgeInsets.only(right: 8),
                              child: Icon(Icons.chevron_right),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _GenesisZeroArtwork extends StatefulWidget {
  const _GenesisZeroArtwork({required this.art, required this.large});
  final GenesisZeroNftArt art;
  final bool large;

  @override
  State<_GenesisZeroArtwork> createState() => _GenesisZeroArtworkState();
}

class _GenesisZeroArtworkState extends State<_GenesisZeroArtwork> {
  Future<Uint8List?>? _read;

  @override
  void didUpdateWidget(covariant _GenesisZeroArtwork old) {
    super.didUpdateWidget(old);
    if (old.art != widget.art || old.large != widget.large) _read = null;
  }

  @override
  Widget build(BuildContext context) {
    _read ??= widget.art.image(large: widget.large);
    return FutureBuilder<Uint8List?>(
      future: _read,
      builder: (context, state) {
        final bytes = state.data;
        final child = bytes != null
            ? Image.memory(
                bytes,
                fit: widget.large ? BoxFit.contain : BoxFit.cover,
                cacheWidth: widget.large ? 900 : 180,
                semanticLabel: widget.art.title,
                errorBuilder: (_, __, ___) =>
                    const Center(child: Icon(Icons.broken_image_outlined)),
              )
            : state.connectionState != ConnectionState.done
            ? const Center(
                child: SizedBox(
                  width: 19,
                  height: 19,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              )
            : Center(
                child: widget.large
                    ? const Text('Revealed NFT artwork unavailable')
                    : const Icon(Icons.image_outlined),
              );
        final frame = ClipRRect(
          borderRadius: BorderRadius.circular(widget.large ? 14 : 7),
          child: ColoredBox(
            color: Theme.of(context).colorScheme.surfaceContainerHighest,
            child: SizedBox.expand(child: child),
          ),
        );
        return widget.large ? AspectRatio(aspectRatio: 1, child: frame) : frame;
      },
    );
  }
}

class GenesisZeroCover extends StatefulWidget {
  const GenesisZeroCover({
    super.key,
    required this.media,
    required this.bind,
    this.thumb = false,
    this.large = false,
  });
  final GenesisZeroGalleryMedia media;
  final String bind;
  final bool thumb, large;

  @override
  State<GenesisZeroCover> createState() => _GenesisZeroCoverState();
}

class _GenesisZeroCoverState extends State<GenesisZeroCover> {
  Future<Uint8List?>? _read;
  @override
  void didUpdateWidget(covariant GenesisZeroCover old) {
    super.didUpdateWidget(old);
    if (old.bind != widget.bind ||
        old.media != widget.media ||
        old.large != widget.large)
      _read = null;
  }

  @override
  Widget build(BuildContext context) {
    _read ??= widget.media.cover(widget.bind, loadOriginal: widget.large);
    final colors = Theme.of(context).colorScheme;
    return ClipRRect(
      borderRadius: BorderRadius.circular(widget.thumb ? 6 : 14),
      child: FutureBuilder<Uint8List?>(
        future: _read,
        builder: (context, snapshot) {
          final bytes = snapshot.data;
          Widget content;
          if (bytes != null) {
            content = Image.memory(
              bytes,
              fit: widget.thumb ? BoxFit.cover : BoxFit.contain,
              cacheWidth: widget.thumb ? 180 : 620,
              excludeFromSemantics: true,
              errorBuilder: (_, __, ___) =>
                  const Center(child: Icon(Icons.broken_image_outlined)),
            );
          } else {
            content = Center(
              child: snapshot.connectionState != ConnectionState.done
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : widget.thumb
                  ? const Icon(Icons.image_outlined)
                  : Text(
                      snapshot.hasError
                          ? 'Collection cover temporarily unavailable'
                          : 'No supported collection preview',
                    ),
            );
          }
          final frame = ColoredBox(
            color: colors.surfaceContainerHighest,
            child: SizedBox.expand(child: content),
          );
          return widget.thumb
              ? frame
              : AspectRatio(aspectRatio: 16 / 9, child: frame);
        },
      ),
    );
  }
}
