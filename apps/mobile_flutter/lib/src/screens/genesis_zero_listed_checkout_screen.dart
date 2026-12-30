import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/genesis_zero_listed_approval.dart';
import '../services/genesis_zero_listed_checkout.dart';
import '../services/genesis_zero_submission_journal.dart';
import '../services/genesis_zero_tn10_source.dart';
import '../services/network_settings.dart';
import '../widgets/hub21_material.dart';

class GenesisZeroListedCheckoutScreen extends StatefulWidget {
  const GenesisZeroListedCheckoutScreen({
    super.key,
    required this.sender,
    required this.source,
    required this.walletCurrent,
    this.bindId,
    this.listingId,
    this.offerId,
  });
  final String sender;
  final GenesisZeroTn10Source source;
  final bool Function() walletCurrent;
  final String? bindId, listingId, offerId;

  @override
  State<GenesisZeroListedCheckoutScreen> createState() =>
      _GenesisZeroListedCheckoutScreenState();
}

class _GenesisZeroListedCheckoutScreenState
    extends State<GenesisZeroListedCheckoutScreen> {
  late final _bind = TextEditingController(text: widget.bindId);
  late final _listing = TextEditingController(text: widget.listingId);
  late final _offer = TextEditingController(text: widget.offerId);
  late final _checkout = GenesisZeroListedCheckout(
    widget.source,
    widget.sender,
    _current,
  );
  GenesisZeroSavedSubmission? _saved;
  Timer? _timer;
  var _busy = false;
  var _loaded = false;
  var _invalidated = false;
  String? _message;
  String? _confirmed;

  bool _current() =>
      mounted &&
      !_invalidated &&
      NetworkSettings.isTestnet &&
      widget.walletCurrent();

  @override
  void initState() {
    super.initState();
    NetworkSettings.network.addListener(_networkChanged);
    unawaited(_restore());
    _timer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (_saved != null &&
          _saved!.state != GenesisZeroSubmissionState.prepared) {
        unawaited(_confirmSaved(quiet: true));
      }
    });
  }

  @override
  void dispose() {
    NetworkSettings.network.removeListener(_networkChanged);
    _timer?.cancel();
    _bind.dispose();
    _listing.dispose();
    _offer.dispose();
    super.dispose();
  }

  void _networkChanged() {
    _invalidated = true;
    _timer?.cancel();
    if (mounted) setState(() {});
  }

  void _status(String status) {
    if (_current()) setState(() => _message = status);
  }

  Future<void> _restore() async {
    if (!_current()) return;
    try {
      final saved = await _checkout.journal.read();
      if (_current())
        setState(() {
          _saved = saved;
          _loaded = true;
        });
    } catch (_) {
      if (_current()) {
        setState(() => _loaded = false);
        _status(
          'The saved transaction could not be checked. Reopen this screen before starting a new offer.',
        );
      }
    }
  }

  Future<void> _accept() async {
    if (!_current() || !_loaded || _busy || _saved != null) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _confirmed = null;
    });
    try {
      final id = await _checkout.accept(
        bindId: _bind.text.trim().toLowerCase(),
        listingId: _listing.text.trim().toLowerCase(),
        offerId: _offer.text.trim().toLowerCase(),
        progress: _status,
        review: _review,
      );
      _status(
        id == null
            ? 'Review cancelled. Nothing submitted.'
            : 'TN10 acknowledged the transaction. Waiting for confirmation…',
      );
    } on FormatException catch (error) {
      _status(error.message);
    } on PlatformException {
      _status(
        'Android did not complete the request. Check the saved transaction below before retrying.',
      );
    } catch (_) {
      _status(
        'The TN10 request did not complete. Check the saved transaction below before retrying.',
      );
    } finally {
      await _restore();
      if (_current()) setState(() => _busy = false);
    }
  }

  Future<bool> _review(GenesisZeroListedApproval draft) async {
    if (!_current()) return false;
    final tx = draft.transaction;
    final outputs = (tx['outputs'] as List).cast<Map>();
    final approved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Accept offer · TN10'),
        content: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('NFT slot #${draft.slot} will leave this wallet.'),
              Text('Sale proceeds: ${_tkas(draft.proceeds)} tKAS'),
              Text(
                'Listing capital returned: ${_tkas(draft.returnedCapital)} tKAS',
              ),
              Text('Total transaction fee: ${_tkas(draft.fee)} tKAS'),
              const SizedBox(height: 8),
              const Text(
                'Android will ask you to authorize this exact transaction before sending it.',
              ),
              const SizedBox(height: 12),
              ExpansionTile(
                title: Text('Review all ${outputs.length} outputs'),
                children: [
                  for (var i = 0; i < outputs.length; i++)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: SelectableText(
                        '#${i + 1} · ${_tkas(int.parse(outputs[i]['value'] as String))} tKAS\n'
                        '${outputs[i]['scriptPublicKey']}',
                      ),
                    ),
                  SelectableText('Transaction ID\n${draft.txid}'),
                ],
              ),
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
            child: const Text('Authorize & send'),
          ),
        ],
      ),
    );
    return approved == true && _current();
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
      if (await _checkout.confirmSaved() && _current()) {
        setState(() {
          _confirmed = saved.txid;
          _message = 'Confirmed on the TN10 selected chain.';
        });
      } else if (!quiet) {
        _status('The TN10 node has not confirmed this transaction yet.');
      }
    } catch (_) {
      if (!quiet)
        _status(
          'Not confirmed yet. The transaction remains saved. Do not send it again.',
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

  static String _tkas(int sompi) {
    final fractional = (sompi % 100000000)
        .toString()
        .padLeft(8, '0')
        .replaceFirst(RegExp(r'0+$'), '');
    return '${sompi ~/ 100000000}${fractional.isEmpty ? '' : '.$fractional'}';
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    return Scaffold(
      appBar: AppBar(title: const Text('Accept listed NFT offer')),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(18),
          children: [
            if (!_current())
              const Hub21Readable(
                child: Text(
                  'The selected wallet or network changed. Reopen this screen on TN10.',
                ),
              )
            else ...[
              const Hub21Readable(
                child: Text(
                  'Testnet 10 only. Use the original listing and an open Genesis Zero offer for the same NFT or collection. Auctions with bids are not supported here.',
                ),
              ),
              const SizedBox(height: 12),
              if (saved == null) ...[
                _field(_bind, 'Collection BIND transaction ID'),
                _field(_listing, 'Original LIST transaction ID'),
                _field(_offer, 'Offer MAKE transaction ID'),
                FilledButton(
                  onPressed: _busy || !_loaded ? null : _accept,
                  child: const Text('Review offer'),
                ),
              ] else ...[
                Hub21Readable(child: SelectableText(saved.txid)),
                Hub21Readable(
                  child: Text(switch (saved.state) {
                    GenesisZeroSubmissionState.prepared =>
                      'Saved, but not sent.',
                    GenesisZeroSubmissionState.uncertain =>
                      'Network outcome unknown. Do not pay again.',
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
              if (_confirmed case final txid?)
                Hub21Readable(child: SelectableText(txid)),
            ],
          ],
        ),
      ),
    );
  }

  Widget _field(TextEditingController controller, String label) => TextField(
    controller: controller,
    enabled: !_busy,
    autocorrect: false,
    decoration: InputDecoration(labelText: label),
    maxLength: 64,
    inputFormatters: [FilteringTextInputFormatter.allow(RegExp('[0-9a-fA-F]'))],
  );
}
