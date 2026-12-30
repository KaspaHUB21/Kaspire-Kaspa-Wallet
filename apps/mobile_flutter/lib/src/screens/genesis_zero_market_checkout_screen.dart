import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../kaspa_address.dart';
import '../services/genesis_zero_gallery_item.dart';
import '../services/genesis_zero_gallery_media.dart';
import '../services/genesis_zero_gallery_receipts.dart';
import '../services/genesis_zero_market_approval.dart';
import '../services/genesis_zero_market_checkout.dart';
import '../services/genesis_zero_mint_costs.dart';
import '../services/genesis_zero_submission_journal.dart';
import '../services/genesis_zero_tn10_source.dart';
import '../services/network_settings.dart';
import '../widgets/hub21_material.dart';
import '../widgets/genesis_zero_mint_status.dart';
import 'genesis_zero_gallery.dart';

class GenesisZeroMarketCheckoutScreen extends StatefulWidget {
  const GenesisZeroMarketCheckoutScreen({
    super.key,
    required this.sender,
    required this.source,
    required this.walletCurrent,
    this.suggested = GenesisZeroAction.mint,
    this.bindId,
    this.collectionId,
    this.collectionName,
    this.mintTerms,
    this.itemId,
    this.itemIndex,
    this.marketId,
  });
  final String sender;
  final GenesisZeroTn10Source source;
  final bool Function() walletCurrent;
  final GenesisZeroAction suggested;
  final String? bindId, itemId, marketId;
  final String? collectionId, collectionName;
  final int? itemIndex;
  final GenesisZeroMintTerms? mintTerms;

  @override
  State<GenesisZeroMarketCheckoutScreen> createState() =>
      _GenesisZeroMarketCheckoutScreenState();
}

class _GenesisZeroMarketCheckoutScreenState
    extends State<GenesisZeroMarketCheckoutScreen> {
  late final _checkout = GenesisZeroMarketCheckout(
    widget.source,
    widget.sender,
    _current,
  );
  late final _bind = TextEditingController(text: widget.bindId);
  late final _item = TextEditingController(text: widget.itemId);
  late final _index = TextEditingController(
    text: widget.itemIndex?.toString() ?? '1',
  );
  late final _market = TextEditingController(text: widget.marketId);
  final _recipient = TextEditingController(),
      _amount = TextEditingController(),
      _floor = TextEditingController(),
      _period = TextEditingController(),
      _increment = TextEditingController(),
      _lockTime = TextEditingController();
  late var _action = widget.suggested;
  int _style = 0;
  var _busy = false, _ready = false, _invalid = false;
  String? _message, _confirmed;
  final _received = <GenesisZeroGalleryItem>[];
  late final _media = GenesisZeroGalleryMedia(widget.source);
  Map? _auctionPreview;
  GenesisZeroSavedSubmission? _saved;
  Timer? _timer;

  bool _current() =>
      mounted &&
      !_invalid &&
      NetworkSettings.isTestnet &&
      widget.walletCurrent();

  @override
  void initState() {
    super.initState();
    NetworkSettings.network.addListener(_networkChanged);
    unawaited(_initialize());
    _timer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_saved != null &&
          _saved!.state != GenesisZeroSubmissionState.prepared) {
        unawaited(_confirmSaved(quiet: true));
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    NetworkSettings.network.removeListener(_networkChanged);
    for (final c in [
      _bind,
      _item,
      _index,
      _market,
      _recipient,
      _amount,
      _floor,
      _period,
      _increment,
      _lockTime,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  void _networkChanged() {
    _invalid = true;
    _timer?.cancel();
    if (mounted) setState(() {});
  }

  void _status(String status) {
    if (_current()) setState(() => _message = status);
  }

  Future<void> _initialize() async {
    await _restore();
    if (_ready &&
        _saved == null &&
        _action.lineage &&
        _market.text.isNotEmpty) {
      await _readAuction();
    }
  }

  Future<void> _readAuction() async {
    if (!_current() || !_action.lineage || _busy) return;
    final id = _market.text.trim().toLowerCase();
    if (!GenesisZeroTn10Source.validId(id)) {
      _status(
        'Select an English auction from Recent market history, or enter its original listing.',
      );
      return;
    }
    setState(() {
      _busy = true;
      _auctionPreview = null;
      _message = 'Checking the original auction escrow…';
    });
    bool same() =>
        _current() &&
        id == _market.text.trim().toLowerCase() &&
        _action.lineage;
    try {
      final result = await _checkout.inspectAuction(id, (count) {
        if (same())
          _status('Finding the current auction escrow · $count verified bids…');
      });
      if (same())
        setState(() {
          _auctionPreview = result;
          _message = null;
        });
    } on FormatException catch (error) {
      if (same()) _status(error.message);
    } catch (_) {
      if (same())
        _status('Could not verify the current TN10 bid history. Try again.');
    } finally {
      if (_current()) setState(() => _busy = false);
    }
  }

  Future<void> _restore() async {
    if (!_current()) return;
    try {
      final saved = await _checkout.journal.read();
      if (_current())
        setState(() {
          _saved = saved;
          _ready = true;
        });
    } catch (_) {
      if (_current()) {
        setState(() => _ready = false);
        _status('The saved Genesis Zero transaction could not be checked.');
      }
    }
  }

  bool get _hasAmount => [
    GenesisZeroAction.list,
    GenesisZeroAction.bid,
    GenesisZeroAction.collectionOffer,
    GenesisZeroAction.itemOffer,
  ].contains(_action);
  Map<String, String> _listing() => switch (_style) {
    0 => {'price': _toSompi(_amount.text)},
    1 => {
      'start': _toSompi(_amount.text),
      'floor': _toSompi(_floor.text),
      'hours': _period.text.trim(),
    },
    _ => {
      'reserve': _toSompi(_amount.text),
      'increment': _toSompi(_increment.text),
      'minutes': _period.text.trim(),
    },
  };

  static String _toSompi(String raw) {
    final text = raw.trim().replaceAll(',', '.');
    if (!RegExp(r'^[0-9]{1,10}(?:\.[0-9]{1,8})?$').hasMatch(text)) {
      throw const FormatException(
        'Enter a tKAS amount with at most eight decimal places.',
      );
    }
    final parts = text.split('.');
    final value =
        BigInt.parse(parts.first) * BigInt.from(100000000) +
        BigInt.parse(parts.length > 1 ? parts[1].padRight(8, '0') : '0');
    if (value <= BigInt.zero)
      throw const FormatException('Enter a positive tKAS amount.');
    return value.toString();
  }

  Future<void> _execute() async {
    if (!_current() || !_ready || _busy || _saved != null) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _confirmed = null;
    });
    try {
      final id = await _checkout.execute(
        action: _action,
        bindId: _bind.text.trim().toLowerCase(),
        collectionFromLink: widget.collectionId,
        itemId: _action.item ? _item.text.trim().toLowerCase() : null,
        itemIndex: _action.item ? int.tryParse(_index.text.trim()) : null,
        itemLockTime: _action.item ? _lockTime.text.trim() : null,
        marketId: _action.listing || _action.offer
            ? _market.text.trim().toLowerCase()
            : null,
        style: _style,
        terms: _action == GenesisZeroAction.list ? _listing() : const {},
        recipient: _action == GenesisZeroAction.transfer
            ? _recipient.text.trim().toLowerCase()
            : null,
        amountSompi: _hasAmount && _action != GenesisZeroAction.list
            ? _toSompi(_amount.text)
            : null,
        review: _review,
        report: _status,
      );
      _status(
        id == null
            ? 'Review cancelled. Nothing submitted.'
            : 'Submitted to TN10. Waiting for confirmation…',
      );
    } on FormatException catch (error) {
      _status(error.message);
    } catch (_) {
      _status(
        'The action did not complete. Check for a saved transaction before retrying.',
      );
    } finally {
      await _restore();
      if (_current()) setState(() => _busy = false);
    }
  }

  Future<bool> _review(GenesisZeroMarketApproval draft) async {
    if (!_current()) return false;
    final tx = draft.transaction;
    final outputs = (tx['outputs'] as List).cast<Map>();
    final mint = draft.mintCosts;
    final roles = mint?.outputRoles;
    final approval = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('${_action.label} · TN10'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (mint != null) _MintCostSummary(costs: mint),
              if (draft.itemSlot != null) Text('NFT slot #${draft.itemSlot}'),
              if (mint == null && draft.price != null)
                Text('Price or bid: ${_tkas(draft.price!)} tKAS'),
              if (draft.reserve > 0)
                Text(
                  'Fee reserve in the contract: ${_tkas(draft.reserve)} tKAS',
                ),
              if (mint == null)
                Text('Transaction fee: ${_tkas(draft.fee)} tKAS'),
              if (_action == GenesisZeroAction.transfer)
                SelectableText('Recipient\n${_recipient.text.trim()}'),
              if (!draft.requiresSignature)
                const Text(
                  'Settlement spends the auction escrow, not your personal wallet.',
                ),
              ExpansionTile(
                title: Text('Review all ${outputs.length} outputs'),
                children: [
                  for (final (i, output) in outputs.indexed)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: SelectableText(
                        "#${i + 1}${roles == null ? '' : ' · ${roles[i]}'} · ${_tkas(int.parse(output['value'] as String))} tKAS\n${output['scriptPublicKey']}",
                      ),
                    ),
                ],
              ),
              SelectableText('TN10 transaction ID\n${draft.txid}'),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(
              draft.requiresSignature
                  ? 'Authorize & send'
                  : 'Submit settlement',
            ),
          ),
        ],
      ),
    );
    return approval == true && _current();
  }

  Future<void> _confirmSaved({bool quiet = false}) async {
    final saved = _saved;
    if (!_current() ||
        _busy ||
        saved == null ||
        saved.state == GenesisZeroSubmissionState.prepared)
      return;
    setState(() => _busy = true);
    try {
      List<GenesisZeroGalleryItem> items = const [];
      if (await _checkout.confirmSaved(
            onConfirmed: (tx) async {
              items = GenesisZeroGalleryItem.inTransaction(
                tx,
                kaspaOwnerIdFromAddress(widget.sender),
              );
              if (items.isNotEmpty) {
                // Use the signed transaction's actual family, not the action selector.
                final bind =
                    items.every((i) => i.collection == widget.collectionId)
                    ? widget.bindId
                    : null;
                try {
                  await GenesisZeroGalleryReceipts(widget.sender)
                      .put(saved.txid, bind);
                } catch (_) {
                  /* Wallet history remains a fallback. */
                }
              }
            },
          ) &&
          _current()) {
        setState(() {
          _confirmed = saved.txid;
          _received
            ..clear()
            ..addAll(items);
          _message = items.isEmpty
              ? 'Confirmed on the TN10 selected chain. No NFT delivery was identified in this result.'
              : 'Confirmed on TN10 · ${items.length} NFT output${items.length == 1 ? '' : 's'} received by this wallet.';
        });
      } else if (!quiet) {
        _status('Waiting for this exact transaction to confirm.');
      }
    } catch (_) {
      if (!quiet)
        _status(
          'No confirmation yet. The transaction remains saved. Do not send it again.',
        );
    } finally {
      await _restore();
      if (_current()) setState(() => _busy = false);
    }
  }

  Future<void> _discardUnsent() async {
    final saved = _saved;
    if (!_current() ||
        _busy ||
        saved == null ||
        saved.state != GenesisZeroSubmissionState.prepared)
      return;
    setState(() => _busy = true);
    try {
      if (await _checkout.journal.discardUnsent(saved.txid))
        _status('Unsent transaction discarded. Nothing was sent.');
    } catch (_) {
      _status('Could not discard the unsent transaction.');
    } finally {
      await _restore();
      if (_current()) setState(() => _busy = false);
    }
  }

  static String _tkas(int n) {
    final fraction = (n % 100000000)
        .toString()
        .padLeft(8, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    return '${n ~/ 100000000}${fraction.isEmpty ? '' : '.$fraction'}';
  }

  Widget _field(
    TextEditingController c,
    String label, {
    int? max,
    TextInputType? keyboard,
    int lines = 1,
    ValueChanged<String>? onChanged,
  }) => Padding(
    padding: const EdgeInsets.only(top: 10),
    child: TextField(
      controller: c,
      enabled: !_busy,
      autocorrect: false,
      maxLength: max,
      maxLines: lines,
      onChanged: onChanged,
      keyboardType: keyboard,
      decoration: InputDecoration(labelText: label),
    ),
  );

  Widget _auctionHistory() {
    final preview = _auctionPreview;
    final bids = preview == null
        ? const <Map>[]
        : (preview['bids'] as List).cast<Map>();
    final reserve = preview == null
        ? null
        : GenesisZeroMarketApproval.integer(preview['reserveSompi']);
    final highest = bids.isEmpty
        ? null
        : GenesisZeroMarketApproval.integer(bids.last['amountSompi']);
    final nextBid = highest == null
        ? reserve
        : highest +
              GenesisZeroMarketApproval.integer(preview!['incrementSompi']);
    return Hub21Readable(
      child: Card(
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Automatic bid history',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 6),
              Text(
                preview == null
                    ? 'Kaspire follows the on-chain auction outputs for you. No bid transaction IDs needed.'
                    : bids.isEmpty
                    ? 'Original escrow is live. No confirmed bids yet.'
                    : 'Live escrow verified · ${bids.length} confirmed bids',
              ),
              if (highest != null) Text('Highest bid: ${_tkas(highest)} tKAS'),
              if (nextBid != null && _action == GenesisZeroAction.bid)
                Text('Minimum next bid: ${_tkas(nextBid)} tKAS'),
              if (bids.isNotEmpty)
                ExpansionTile(
                  title: const Text('Show confirmed bids · newest first'),
                  children: [
                    for (final (i, row) in bids.indexed.toList().reversed)
                      ListTile(
                        dense: true,
                        title: Text('Bid ${i + 1}'),
                        trailing: Text(
                          '${_tkas(GenesisZeroMarketApproval.integer(row['amountSompi']))} tKAS',
                        ),
                      ),
                  ],
                ),
              OutlinedButton.icon(
                onPressed: _busy ? null : _readAuction,
                icon: const Icon(Icons.sync),
                label: Text(
                  preview == null ? 'Check bid history' : 'Refresh bid history',
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    return Scaffold(
      appBar: AppBar(title: const Text('Genesis Zero actions · TN10')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(18),
          children: [
            if (!_current())
              const Hub21Readable(
                child: Text(
                  'The active wallet or network changed. Reopen this screen on TN10.',
                ),
              )
            else ...[
              if (saved == null) ...[
                const Hub21Readable(
                  child: Text(
                    'Experimental · Testnet 10. Some Genesis Zero actions are not supported. Transactions use confirmed tKAS only.',
                  ),
                ),
                DropdownButtonFormField<GenesisZeroAction>(
                  initialValue: _action,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Action'),
                  items: GenesisZeroAction.values
                      .map(
                        (a) => DropdownMenuItem(value: a, child: Text(a.label)),
                      )
                      .toList(),
                  onChanged: _busy
                      ? null
                      : (value) => setState(() {
                          _action = value!;
                          _message = null;
                          _auctionPreview = null;
                        }),
                ),
                if (widget.collectionName case final name?)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const Icon(Icons.collections_bookmark_outlined),
                    title: Text(name),
                    subtitle: const Text(
                      'Collection publication found automatically',
                    ),
                  ),
                if (_action == GenesisZeroAction.mint)
                  Hub21Readable(
                    child: widget.mintTerms == null
                        ? const Text(
                            'Review the exact mint cost and wallet debit before approving. No payment is made at the review step.',
                          )
                        : GenesisZeroMintTermsNote(terms: widget.mintTerms!),
                  ),
                if (!_action.lineage && widget.collectionId == null)
                  _field(_bind, 'Collection BIND transaction ID', max: 64),
                if (_action.item) ...[
                  _field(
                    _item,
                    'Transaction that created the current NFT output',
                    max: 64,
                  ),
                  _field(
                    _index,
                    'NFT output index (zero-based)',
                    max: 2,
                    keyboard: TextInputType.number,
                  ),
                  ExpansionTile(
                    title: const Text('Advanced · item transaction'),
                    children: [
                      _field(
                        _lockTime,
                        'Lock time, only if missing from TN10 history',
                        max: 12,
                        keyboard: TextInputType.number,
                      ),
                    ],
                  ),
                ],
                if ((_action.listing || _action.offer) &&
                    (!_action.lineage || widget.marketId == null))
                  _field(
                    _market,
                    _action.listing
                        ? 'Original LIST transaction ID'
                        : 'Offer MAKE transaction ID',
                    max: 64,
                    onChanged: (_) => setState(() {
                      _auctionPreview = null;
                      _message = null;
                    }),
                  ),
                if (_action.lineage) ...[
                  _auctionHistory(),
                  ExpansionTile(
                    title: const Text('Advanced · collection'),
                    children: [
                      _field(
                        _bind,
                        'Collection BIND (optional override)',
                        max: 64,
                      ),
                    ],
                  ),
                ],
                if (_action == GenesisZeroAction.transfer)
                  _field(_recipient, 'Recipient TN10 address', max: 82),
                if (_action == GenesisZeroAction.list)
                  DropdownButtonFormField<int>(
                    initialValue: _style,
                    decoration: const InputDecoration(
                      labelText: 'Listing type',
                    ),
                    items: const [
                      DropdownMenuItem(value: 0, child: Text('Fixed price')),
                      DropdownMenuItem(value: 1, child: Text('Dutch auction')),
                      DropdownMenuItem(
                        value: 2,
                        child: Text('English auction'),
                      ),
                    ],
                    onChanged: _busy
                        ? null
                        : (value) => setState(() => _style = value!),
                  ),
                if (_hasAmount)
                  _field(
                    _amount,
                    (_action == GenesisZeroAction.bid
                            ? 'Bid'
                            : _action == GenesisZeroAction.list && _style == 1
                            ? 'Start price'
                            : _action == GenesisZeroAction.list && _style == 2
                            ? 'Reserve price'
                            : 'Price') +
                        ' (tKAS)',
                    max: 19,
                    keyboard: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                  ),
                if (_action == GenesisZeroAction.list && _style != 0) ...[
                  if (_style == 1)
                    _field(
                      _floor,
                      'Floor price (tKAS)',
                      max: 19,
                      keyboard: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                    )
                  else
                    _field(
                      _increment,
                      'Minimum bid increment (tKAS)',
                      max: 19,
                      keyboard: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                    ),
                  _field(
                    _period,
                    _style == 1
                        ? 'Duration (whole hours)'
                        : 'Duration (whole minutes)',
                    max: 6,
                    keyboard: TextInputType.number,
                  ),
                ],
                const SizedBox(height: 12),
                FilledButton(
                  onPressed: _busy || !_ready ? null : _execute,
                  child: const Text('Verify & review TN10 action'),
                ),
              ] else ...[
                Hub21Readable(child: SelectableText(saved.txid)),
                Hub21Readable(
                  child: Text(switch (saved.state) {
                    GenesisZeroSubmissionState.prepared =>
                      'Saved, but not sent.',
                    GenesisZeroSubmissionState.uncertain =>
                      'Network outcome unknown. Do not send again.',
                    GenesisZeroSubmissionState.acknowledged =>
                      'Submitted · awaiting TN10 confirmation.',
                  }),
                ),
                if (saved.state == GenesisZeroSubmissionState.prepared)
                  OutlinedButton(
                    onPressed: _busy ? null : _discardUnsent,
                    child: const Text('Discard unsent transaction'),
                  )
                else
                  OutlinedButton(
                    onPressed: _busy ? null : () => _confirmSaved(),
                    child: const Text('Check confirmation'),
                  ),
              ],
              if (_busy) const LinearProgressIndicator(),
              if (_message case final message?)
                Hub21Readable(child: Text(message)),
              if (_confirmed case final id?)
                Hub21Readable(
                  child: Card(
                    clipBehavior: Clip.antiAlias,
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            _received.any((item) => item.mint)
                                ? 'Mint receipt'
                                : 'TN10 receipt',
                            style: Theme.of(context).textTheme.titleLarge,
                          ),
                          if (_received.isNotEmpty &&
                              widget.bindId != null &&
                              _received.every(
                                (item) =>
                                    item.collection == widget.collectionId,
                              )) ...[
                            const SizedBox(height: 10),
                            GenesisZeroCover(
                              media: _media,
                              bind: widget.bindId!,
                              large: true,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              widget.collectionName ??
                                  'Genesis Zero collection',
                            ),
                            const Text(
                              'Collection cover · not the individual NFT reveal.',
                            ),
                          ],
                          for (final item in _received)
                            ListTile(
                              contentPadding: EdgeInsets.zero,
                              leading: const Icon(Icons.token_outlined),
                              title: Text('NFT slot #${item.slot + 1}'),
                              subtitle: Text(
                                'Confirmed output ${item.index} · ${item.collection.substring(0, 10)}…',
                              ),
                            ),
                          const SizedBox(height: 6),
                          SelectableText(id),
                          if (_received.isNotEmpty)
                            const Padding(
                              padding: EdgeInsets.only(top: 10),
                              child: Text(
                                'Find live holdings in Genesis Zero → My NFTs.',
                              ),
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

class _MintCostSummary extends StatelessWidget {
  const _MintCostSummary({required this.costs});
  final GenesisZeroMintCosts costs;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final terms = costs.terms;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text('Total mint cost', style: theme.textTheme.titleMedium),
        Text(
          genesisZeroTkas(costs.total),
          style: theme.textTheme.headlineSmall?.copyWith(
            fontWeight: FontWeight.w700,
            color: theme.colorScheme.primary,
          ),
        ),
        if (costs.creatorReturnsToPayer)
          Text(
            'Net wallet debit: ${genesisZeroTkas(costs.spendableDecrease)}. The creator payment returns to this wallet.',
          ),
        const Divider(),
        Text('Creator price: ${genesisZeroTkas(terms.creator)}'),
        Text('Protocol fees: ${genesisZeroTkas(terms.protocol)}'),
        Text('Funding held in the NFT: ${genesisZeroTkas(terms.nftFunding)}'),
        Text('Network fee: ${genesisZeroTkas(costs.fee)}'),
        if (costs.counterContribution != 0)
          Text(
            'Mint counter adjustment: ${genesisZeroTkas(-costs.counterContribution)}',
          ),
        Text(
          'Change to your wallet: ${genesisZeroTkas(costs.change)}',
          style: theme.textTheme.bodySmall,
        ),
        const SizedBox(height: 8),
      ],
    );
  }
}
