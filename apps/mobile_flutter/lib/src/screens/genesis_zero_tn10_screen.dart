import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../platform.dart';
import '../services/genesis_zero_chain_readback.dart';
import '../services/genesis_zero_collection_link.dart';
import '../services/genesis_zero_collection_source.dart';
import '../services/genesis_zero_gallery_media.dart';
import '../services/genesis_zero_market_probe.dart';
import '../services/genesis_zero_market_checkout.dart';
import '../services/genesis_zero_mint_availability.dart';
import '../services/genesis_zero_mint_counters.dart';
import '../services/genesis_zero_payload.dart';
import '../services/genesis_zero_programs.dart';
import '../services/genesis_zero_tn10_source.dart';
import '../services/network_settings.dart';
import '../services/ots_tn10_rpc.dart';
import '../widgets/genesis_zero_mint_status.dart';
import '../widgets/hub21_material.dart';
import 'genesis_zero_listed_checkout_screen.dart';
import 'genesis_zero_gallery.dart';
import 'genesis_zero_market_checkout_screen.dart';

const _testBuild = bool.fromEnvironment('KASPIRE_ANDROID_GENESIS_ZERO_TN10');

bool get genesisZeroLinksSupported => _testBuild && isAndroidNative;

bool genesisZeroEnabled(KaspaNetwork network) =>
    genesisZeroLinksSupported && network == KaspaNetwork.tn10;

/// TN10 inspector and entry point for the isolated listed offer flow.
class GenesisZeroTn10Screen extends StatefulWidget {
  const GenesisZeroTn10Screen({
    super.key,
    this.source,
    this.sender,
    this.walletCurrent,
    this.initialCollectionLink,
    this.initialCollection,
    this.advanced = false,
  });
  final GenesisZeroTn10Source? source;
  final String? sender;
  final bool Function()? walletCurrent;
  final String? initialCollectionLink;
  final GenesisZeroLaunchCandidate? initialCollection;
  final bool advanced;

  @override
  State<GenesisZeroTn10Screen> createState() => _GenesisZeroTn10ScreenState();
}

class _GenesisZeroTn10ScreenState extends State<GenesisZeroTn10Screen> {
  final _txid = TextEditingController();
  late final _link = TextEditingController(text: widget.initialCollectionLink);
  late final _source = widget.source ?? GenesisZeroTn10Source();
  late final _media = GenesisZeroGalleryMedia(_source);
  late final _mintAvailability = GenesisZeroMintAvailabilityReader(_source);
  GenesisZeroObservation? _result;
  late GenesisZeroLaunchCandidate? _collection = widget.initialCollection;
  String? _error;
  String? _linkProgress;
  String? _chainStatus;
  String? _programStatus;
  String? _marketStatus;
  String? _marketHistoryStatus;
  final _marketCandidates = <String, GenesisZeroMarketCandidate>{};
  int? _nextMarketOffset;
  bool _loading = false;
  int _revision = 0;

  bool get _enabled => genesisZeroEnabled(NetworkSettings.network.value);

  @override
  void initState() {
    super.initState();
    NetworkSettings.network.addListener(_networkChanged);
    if (widget.initialCollectionLink != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _openCollectionLink();
      });
    }
  }

  @override
  void dispose() {
    NetworkSettings.network.removeListener(_networkChanged);
    _revision++;
    _txid.dispose();
    _link.dispose();
    super.dispose();
  }

  void _networkChanged() {
    _revision++;
    _mintAvailability.clear();
    setState(() {
      _result = null;
      _collection = null;
      _error = null;
      _linkProgress = null;
      _chainStatus = null;
      _programStatus = null;
      _marketStatus = null;
      _marketHistoryStatus = null;
      _marketCandidates.clear();
      _nextMarketOffset = null;
      _loading = false;
    });
  }

  Future<void> _openCollectionLink() async {
    if (!_enabled || _loading) return;
    final id = GenesisZeroCollectionLink.parse(_link.text);
    if (id == null) {
      setState(() => _error = 'Paste a kasgenesiszero.com collection link.');
      return;
    }
    FocusScope.of(context).unfocus();
    final revision = ++_revision;
    bool current() => mounted && _enabled && revision == _revision;
    void check() {
      if (!current()) throw const FormatException('Collection view changed.');
    }

    setState(() {
      _loading = true;
      _error = null;
      _linkProgress = 'Finding the collection on Testnet 10…';
      _collection = null;
      _result = null;
      _chainStatus = null;
      _programStatus = null;
      _marketStatus = null;
    });
    try {
      final result = await GenesisZeroCollectionSource(_source)
          .lookupCollection(
            id,
            check: check,
            progress: (page) {
              if (current()) {
                setState(
                  () => _linkProgress = 'Searching TN10 history · page $page',
                );
              }
            },
          );
      if (current()) setState(() => _collection = result);
    } on FormatException catch (error) {
      if (current()) setState(() => _error = error.message);
    } catch (_) {
      if (current()) {
        setState(() => _error = 'TN10 history is unavailable. Try again.');
      }
    } finally {
      if (current())
        setState(() {
          _loading = false;
          _linkProgress = null;
        });
    }
  }

  Future<void> _readMarketHistory({bool older = false}) async {
    final offset = older ? _nextMarketOffset : 0;
    if (!_enabled || _loading || offset == null) return;
    final revision = ++_revision;
    bool current() => mounted && _enabled && revision == _revision;
    setState(() {
      _marketHistoryStatus = older
          ? 'Loading older TN10 market events…'
          : 'Finding recent TN10 market events…';
      _loading = true;
    });
    try {
      final page = await _source.readMarketPage(offset: offset);
      if (!current()) return;
      setState(() {
        // Keep the last view if a refresh fails. A successful refresh starts
        // over at the newest page; append reads deduplicate shifting offsets.
        if (!older) _marketCandidates.clear();
        for (final item in page.candidates) {
          if (_marketCandidates.length < 50)
            _marketCandidates[item.txid] = item;
        }
        _nextMarketOffset = _marketCandidates.length < 50
            ? page.nextOffset
            : null;
        _marketHistoryStatus = _marketCandidates.isEmpty
            ? 'No listing or offer in the pages checked. Market coverage is incomplete.'
            : 'Historical candidates · select one to inspect its on-chain outputs.';
      });
    } catch (_) {
      if (current())
        setState(
          () => _marketHistoryStatus = 'TN10 market history unavailable. Previously found entries may be outdated.',
        );
    } finally {
      if (current()) setState(() => _loading = false);
    }
  }

  Future<void> _lookup({bool collection = false}) async {
    if (!_enabled || _loading) return;
    final id = _txid.text.trim().toLowerCase();
    final revision = ++_revision;
    setState(() {
      _loading = true;
      _error = null;
      _chainStatus = null;
      _programStatus = null;
      _marketStatus = null;
      _result = null;
      if (collection) _collection = null;
    });
    try {
      if (collection) {
        final result = await GenesisZeroCollectionSource(_source).lookup(id);
        if (!mounted || !_enabled || revision != _revision) return;
        setState(() => _collection = result);
      } else {
        final result = await _source.lookup(id);
        if (!mounted || !_enabled || revision != _revision) return;
        setState(() => _result = result);
      }
    } on FormatException catch (error) {
      if (!mounted || !_enabled || revision != _revision) return;
      setState(() => _error = error.message);
    } catch (_) {
      if (!mounted || !_enabled || revision != _revision) return;
      setState(() => _error = 'TN10 data unavailable. Try again later.');
    } finally {
      if (mounted && revision == _revision) setState(() => _loading = false);
    }
  }

  Future<void> _checkListing(GenesisZeroObservation observation) async {
    if (!_enabled || _loading || !identical(observation, _result)) return;
    final revision = ++_revision;
    bool current() =>
        mounted &&
        _enabled &&
        revision == _revision &&
        identical(observation, _result);
    setState(() {
      _marketStatus = 'Checking the original marketplace outputs on TN10…';
      _loading = true;
    });
    try {
      final status = await GenesisZeroMarketProbe(_source)
          .check(observation, current: current);
      if (current()) setState(() => _marketStatus = status);
    } on FormatException catch (error) {
      if (current()) setState(() => _marketStatus = error.message);
    } catch (_) {
      if (current())
        setState(
          () => _marketStatus =
              'The TN10 marketplace outputs could not be checked.',
        );
    } finally {
      if (current()) setState(() => _loading = false);
    }
  }

  Future<void> _checkAcceptances(GenesisZeroLaunchCandidate collection) async {
    if (!_enabled || !identical(collection, _collection) || _loading) return;
    final bind = collection.bindAcceptingBlockHint;
    final init = collection.initAcceptingBlockHint;
    if (bind == null || init == null) {
      setState(
        () => _chainStatus =
            'TN10 history did not provide both accepting block references.',
      );
      return;
    }
    final revision = ++_revision;
    bool current() =>
        mounted &&
        _enabled &&
        revision == _revision &&
        identical(collection, _collection);
    setState(() {
      _error = null;
      _chainStatus = 'Checking INIT and BIND on a synced TN10 node…';
      _loading = true;
    });
    OtsTn10Rpc? node;
    try {
      node = await OtsTn10Rpc.connect();
      if (!current()) return;
      final readback = GenesisZeroChainReadback(node);
      await readback.confirm(
        txid: collection.initId,
        acceptingBlock: init,
        current: current,
      );
      await readback.confirm(
        txid: collection.bindId,
        acceptingBlock: bind,
        current: current,
      );
      if (!current()) return;
      setState(
        () => _chainStatus = 'TN10 node confirmed acceptance of INIT and BIND. Program and live cell verification is still required.',
      );
    } on FormatException catch (error) {
      if (current()) setState(() => _chainStatus = error.message);
    } catch (_) {
      if (current())
        setState(
          () => _chainStatus =
              'TN10 node read unavailable. No acceptance was verified.',
        );
    } finally {
      await node?.close();
      if (current()) setState(() => _loading = false);
    }
  }

  Future<void> _checkPrograms(GenesisZeroLaunchCandidate collection) async {
    if (!_enabled || _loading || !identical(collection, _collection)) return;
    final revision = ++_revision;
    bool current() =>
        mounted &&
        _enabled &&
        revision == _revision &&
        identical(collection, _collection);
    setState(() {
      _programStatus = 'Rebuilding the published collection programs…';
      _loading = true;
    });
    OtsTn10Rpc? node;
    try {
      final record = await GenesisZeroPrograms(_source)
          .verifyOpen(collection, current: current);
      if (!current()) return;
      setState(
        () => _programStatus =
            'Published programs match. Checking the live record cell…',
      );
      node = await OtsTn10Rpc.connect();
      if (!current()) return;
      final live = await GenesisZeroChainReadback(node).matchesLiveCell(
        cell: GenesisZeroPublicCell(
          txid: collection.bindId,
          index: record.index,
          covenant: collection.collectionId,
          script: record.bareScript,
          sompi: record.sompi,
        ),
        current: current,
      );
      if (!current()) return;
      if (!live || record.mintLanes.isEmpty) {
        setState(
          () => _programStatus = live
              ? 'Published programs and live record match. These mint counters are not supported yet.'
              : 'Published programs match, but the live record cell was not found.',
        );
        return;
      }
      setState(
        () => _programStatus =
            'Live record matches. Checking current mint counters…',
      );
      final rows = await node.loadCandidateUtxos(
        record.mintLanes.map((lane) => lane.address).toSet(),
      );
      if (!current()) return;
      final mint = GenesisZeroMintCounters.read(
        collection.collectionId,
        record.mintLanes,
        rows,
      );
      setState(
        () => _programStatus = mint.unknown == 0
            ? 'Live record and mint counters match. ${mint.left} mint slots remain.'
            : 'Live record matches. ${mint.unknown} mint lanes could not be verified; remaining supply is unknown.',
      );
    } on FormatException catch (error) {
      if (current()) setState(() => _programStatus = error.message);
    } catch (_) {
      if (current())
        setState(
          () =>
              _programStatus = 'Local program or TN10 node check unavailable.',
        );
    } finally {
      await node?.close();
      if (current()) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_enabled &&
        !widget.advanced &&
        widget.initialCollectionLink == null &&
        widget.initialCollection == null) {
      void open({
        GenesisZeroLaunchCandidate? collection,
        bool advanced = false,
      }) => Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => GenesisZeroTn10Screen(
            source: _source,
            sender: widget.sender,
            walletCurrent: widget.walletCurrent,
            initialCollection: collection,
            advanced: advanced,
          ),
        ),
      );
      return GenesisZeroGallery(
        source: _source,
        sender: widget.sender,
        current: () =>
            mounted && _enabled && (widget.walletCurrent?.call() ?? true),
        onCollection: (collection) => open(collection: collection),
        onMarket: () => open(advanced: true),
      );
    }
    final observation = _result;
    final collection = _collection;
    final error = _error;
    return Scaffold(
      appBar: AppBar(title: const Text('Genesis Zero · TN10')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(18),
          children: [
            if (!_enabled)
              const Hub21Readable(
                child: Text(
                  'Genesis Zero requires Testnet 10 and a test build.',
                ),
              )
            else ...[
              if (collection == null)
                const Hub21Readable(
                  child: Padding(
                    padding: EdgeInsets.all(12),
                    child: Text(
                      'Inspect collections and market transactions on Testnet 10.',
                    ),
                  ),
                ),
              const SizedBox(height: 16),
              if (collection == null)
                TextField(
                  controller: _link,
                  enabled: !_loading,
                  autocorrect: false,
                  keyboardType: TextInputType.url,
                  textInputAction: TextInputAction.go,
                  onSubmitted: (_) => _openCollectionLink(),
                  decoration: const InputDecoration(
                    labelText: 'Genesis Zero collection link',
                    hintText: 'https://kasgenesiszero.com/#col/…',
                  ),
                ),
              if (collection == null)
                FilledButton.icon(
                  onPressed: _loading ? null : _openCollectionLink,
                  icon: const Icon(Icons.link_rounded),
                  label: const Text('Open collection'),
                ),
              if (_linkProgress case final text?)
                Hub21Readable(child: Text(text)),
              const SizedBox(height: 12),
              if (collection == null)
                TextField(
                  controller: _txid,
                  enabled: !_loading,
                  autocorrect: false,
                  maxLength: 64,
                  decoration: const InputDecoration(
                    labelText: 'TN10 transaction ID',
                  ),
                  inputFormatters: [
                    FilteringTextInputFormatter.allow(RegExp('[0-9a-fA-F]')),
                  ],
                  textInputAction: TextInputAction.search,
                  onSubmitted: (_) => _lookup(),
                ),
              if (collection == null)
                FilledButton.tonalIcon(
                  onPressed: _loading ? null : _lookup,
                  icon: const Icon(Icons.search),
                  label: const Text('Inspect transaction'),
                ),
              if (collection == null)
                OutlinedButton.icon(
                  onPressed: _loading ? null : () => _lookup(collection: true),
                  icon: const Icon(Icons.collections_bookmark_outlined),
                  label: const Text('Find collection from BIND'),
                ),
              if (widget.sender != null && widget.walletCurrent != null)
                FilledButton.tonalIcon(
                  icon: const Icon(Icons.swap_horiz),
                  label: const Text('Mint, transfer & trade · TN10'),
                  onPressed: _loading
                      ? null
                      : () {
                          final style = observation?.payload.marketTerms?.style;
                          final isOffer =
                              style == GenesisZeroMarketStyle.itemOffer ||
                              style == GenesisZeroMarketStyle.collectionOffer;
                          final tag = observation?.payload.tag ?? '';
                          final isItem =
                              tag.startsWith('genesis0/nft/mint') ||
                              tag == 'genesis0/nft/transfer';
                          final action = switch (style) {
                            GenesisZeroMarketStyle.english =>
                              GenesisZeroAction.bid,
                            GenesisZeroMarketStyle.fixed ||
                            GenesisZeroMarketStyle.dutch =>
                              GenesisZeroAction.buy,
                            GenesisZeroMarketStyle.itemOffer ||
                            GenesisZeroMarketStyle.collectionOffer =>
                              GenesisZeroAction.cancelOffer,
                            null =>
                              isItem
                                  ? GenesisZeroAction.transfer
                                  : GenesisZeroAction.mint,
                          };
                          Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => GenesisZeroMarketCheckoutScreen(
                                sender: widget.sender!,
                                source: _source,
                                walletCurrent: widget.walletCurrent!,
                                bindId: collection?.bindId,
                                collectionId: collection?.collectionId,
                                collectionName: collection?.declaredName,
                                suggested: action,
                                marketId: style != null || isOffer
                                    ? observation?.txid
                                    : null,
                                itemId: isItem ? observation?.txid : null,
                                itemIndex: isItem
                                    ? (tag.startsWith('genesis0/nft/mint')
                                          ? 1
                                          : 0)
                                    : null,
                              ),
                            ),
                          );
                        },
                ),
              if (widget.sender != null && widget.walletCurrent != null)
                OutlinedButton.icon(
                  icon: const Icon(Icons.handshake_outlined),
                  label: const Text('Accept listed NFT offer · TN10'),
                  onPressed: _loading
                      ? null
                      : () {
                          final style = observation?.payload.marketTerms?.style;
                          final isOffer =
                              style == GenesisZeroMarketStyle.itemOffer ||
                              style == GenesisZeroMarketStyle.collectionOffer;
                          Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => GenesisZeroListedCheckoutScreen(
                                sender: widget.sender!,
                                source: _source,
                                walletCurrent: widget.walletCurrent!,
                                bindId: collection?.bindId,
                                offerId: isOffer ? observation?.txid : null,
                                listingId: style != null && !isOffer
                                    ? observation?.txid
                                    : null,
                              ),
                            ),
                          );
                        },
                ),
              if (_loading) const LinearProgressIndicator(),
              if (error != null) Hub21Readable(child: Text(error)),
              if (observation != null) _ObservationCard(observation),
              if (observation != null &&
                  observation.payload.marketTerms != null)
                Hub21Readable(
                  child: Card(
                    child: Padding(
                      padding: const EdgeInsets.all(12),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          OutlinedButton.icon(
                            onPressed: _loading
                                ? null
                                : () => _checkListing(observation),
                            icon: const Icon(Icons.fact_check_outlined),
                            label: const Text('Check live escrow outputs'),
                          ),
                          if (_marketStatus case final status?) Text(status),
                        ],
                      ),
                    ),
                  ),
                ),
              if (collection != null)
                Hub21Readable(
                  child: Card(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            collection.declaredName,
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          const SizedBox(height: 8),
                          GenesisZeroCover(
                            media: _media,
                            bind: collection.bindId,
                            large: true,
                          ),
                          const SizedBox(height: 10),
                          Text(
                            'Declared capacity: ${collection.declaredCapacity}',
                          ),
                          const SizedBox(height: 8),
                          GenesisZeroMintStatus(
                            key: ValueKey(collection.bindId),
                            collection: collection,
                            availability: _mintAvailability,
                            current: () =>
                                mounted &&
                                _enabled &&
                                _collection?.bindId == collection.bindId,
                            onRetry: () => setState(_mintAvailability.clear),
                            onMint:
                                _loading ||
                                    widget.sender == null ||
                                    widget.walletCurrent == null
                                ? null
                                : (mintTerms) {
                                    Navigator.of(context).push(
                                      MaterialPageRoute<void>(
                                        builder: (_) =>
                                            GenesisZeroMarketCheckoutScreen(
                                              sender: widget.sender!,
                                              source: _source,
                                              walletCurrent:
                                                  widget.walletCurrent!,
                                              bindId: collection.bindId,
                                              collectionId:
                                                  collection.collectionId,
                                              collectionName:
                                                  collection.declaredName,
                                              mintTerms: mintTerms,
                                            ),
                                      ),
                                    );
                                  },
                          ),
                          const Divider(),
                          const Text('Derived collection ID'),
                          SelectableText(collection.collectionId),
                          const SizedBox(height: 8),
                          const Text('INIT transaction'),
                          SelectableText(collection.initId),
                          const SizedBox(height: 8),
                          const Text(
                            'Reported in TN10 history. Collection programs and live cells have not been independently verified.',
                          ),
                          const SizedBox(height: 8),
                          OutlinedButton.icon(
                            onPressed: _loading
                                ? null
                                : () => _checkAcceptances(collection),
                            icon: const Icon(Icons.fact_check_outlined),
                            label: const Text('Check TN10 acceptance'),
                          ),
                          if (_chainStatus case final status?) Text(status),
                          OutlinedButton.icon(
                            onPressed: _loading
                                ? null
                                : () => _checkPrograms(collection),
                            icon: const Icon(Icons.verified_outlined),
                            label: const Text(
                              'Verify programs and record cell',
                            ),
                          ),
                          if (_programStatus case final status?) Text(status),
                        ],
                      ),
                    ),
                  ),
                ),
              Hub21Readable(
                child: Card(
                  child: Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Recent market history',
                          style: Theme.of(context).textTheme.titleMedium,
                        ),
                        OutlinedButton.icon(
                          onPressed: _loading
                              ? null
                              : () => _readMarketHistory(),
                          icon: const Icon(Icons.storefront_outlined),
                          label: const Text('Find recent listings and offers'),
                        ),
                        if (_marketHistoryStatus case final status?)
                          Text(status),
                        for (final item in _marketCandidates.values)
                          ListTile(
                            key: ValueKey(item.txid),
                            contentPadding: EdgeInsets.zero,
                            title: Text(switch (item.terms.style) {
                              GenesisZeroMarketStyle.fixed =>
                                'Fixed-price listing',
                              GenesisZeroMarketStyle.dutch => 'Dutch listing',
                              GenesisZeroMarketStyle.english =>
                                'English auction',
                              GenesisZeroMarketStyle.itemOffer => 'Item offer',
                              GenesisZeroMarketStyle.collectionOffer =>
                                'Collection offer',
                            }),
                            subtitle: Text(
                              '${_ObservationCard._kas(item.terms.amounts.first)} · ${item.txid.substring(0, 12)}…',
                            ),
                            trailing: const Icon(Icons.chevron_right),
                            onTap: _loading
                                ? null
                                : () {
                                    if (item.terms.style ==
                                            GenesisZeroMarketStyle.english &&
                                        widget.sender != null &&
                                        widget.walletCurrent != null) {
                                      Navigator.of(context).push(
                                        MaterialPageRoute<void>(
                                          builder: (_) =>
                                              GenesisZeroMarketCheckoutScreen(
                                                sender: widget.sender!,
                                                source: _source,
                                                walletCurrent:
                                                    widget.walletCurrent!,
                                                bindId:
                                                    collection?.collectionId ==
                                                        item.collectionId
                                                    ? collection?.bindId
                                                    : null,
                                                marketId: item.txid,
                                                suggested:
                                                    GenesisZeroAction.bid,
                                              ),
                                        ),
                                      );
                                      return;
                                    }
                                    _txid.text = item.txid;
                                    _lookup();
                                  },
                          ),
                        if (_nextMarketOffset != null)
                          TextButton(
                            onPressed: _loading
                                ? null
                                : () => _readMarketHistory(older: true),
                            child: const Text('Load older market events'),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _ObservationCard extends StatelessWidget {
  const _ObservationCard(this.observation);
  final GenesisZeroObservation observation;
  static const _scale = 100000000;

  static String _kas(BigInt sompi) {
    final unit = BigInt.from(_scale);
    final whole = sompi ~/ unit;
    final fraction = (sompi % unit)
        .toString()
        .padLeft(8, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    return fraction.isEmpty ? '$whole tKAS' : '$whole.$fraction tKAS';
  }

  @override
  Widget build(BuildContext context) {
    final terms = observation.payload.marketTerms;
    final names = switch (terms?.style) {
      GenesisZeroMarketStyle.fixed => const ['List price'],
      GenesisZeroMarketStyle.dutch => const [
        'Starting price',
        'Price drop per DAA',
        'Floor price',
        'Anchor DAA',
      ],
      GenesisZeroMarketStyle.english => const [
        'Reserve',
        'End DAA',
        'Bid increment',
      ],
      GenesisZeroMarketStyle.itemOffer ||
      GenesisZeroMarketStyle.collectionOffer => const [
        'Offer price',
        'Offer reserve',
      ],
      null => const <String>[],
    };
    bool isDaa(int i) =>
        (terms?.style == GenesisZeroMarketStyle.dutch && i == 3) ||
        (terms?.style == GenesisZeroMarketStyle.english && i == 1);
    return Hub21Readable(
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                observation.accepted
                    ? 'Reported accepted on TN10'
                    : 'Not accepted',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              SelectableText(observation.txid),
              Text(observation.payload.tag),
              if (terms != null) ...[
                const Divider(),
                const Text('Declared terms · not a verified quote'),
                for (var i = 0; i < names.length; i++) ...[
                  const SizedBox(height: 6),
                  Text(names[i]),
                  SelectableText(
                    isDaa(i)
                        ? terms.amounts[i].toString()
                        : _kas(terms.amounts[i]),
                  ),
                ],
              ],
              const Divider(),
              const Text(
                'Historical covenant outputs · spendability not checked',
              ),
              if (observation.covenantOutputs.isEmpty)
                const Text('No covenant outputs reported.'),
              for (final output in observation.covenantOutputs) ...[
                const SizedBox(height: 8),
                Text(
                  'Output #' +
                      output.index.toString() +
                      ' · ' +
                      _kas(output.sompi),
                ),
                SelectableText(output.covenantId),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
