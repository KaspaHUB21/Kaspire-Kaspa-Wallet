import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/kaspa_api.dart';
import '../services/preferences_service.dart';
import '../theme.dart';
import '../services/app_settings.dart';
import '../services/native_security.dart';
import '../services/network_settings.dart';
import '../kaspa_address.dart';

class AddressBookScreen extends StatefulWidget {
  const AddressBookScreen({
    super.key,
    this.selectAddress = false,
    this.zkas = false,
    this.zkasOwnAddress,
  });
  final bool selectAddress;
  final bool zkas;
  final String? zkasOwnAddress;

  @override
  State<AddressBookScreen> createState() => _AddressBookScreenState();
}

class _AddressBookScreenState extends State<AddressBookScreen> {
  final _preferences = PreferencesService();
  List<AddressBookEntry> _entries = const [];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final entries = await _preferences.getAddressBook();
    if (mounted)
      setState(
        () => _entries = entries
            .where(
              (entry) =>
                  entry.address.toLowerCase().startsWith('zkas:') ==
                  widget.zkas,
            )
            .toList(),
      );
  }

  Future<void> _add() async {
    await _edit();
  }

  Future<void> _edit([AddressBookEntry? existing]) async {
    final name = TextEditingController();
    final address = TextEditingController();
    if (existing != null) {
      name.text = existing.name;
      address.text = existing.address;
    }
    String? error;
    final saved = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: Text(existing == null ? 'Add contact' : 'Edit contact'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: name,
                decoration: const InputDecoration(labelText: 'Name'),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: address,
                decoration: InputDecoration(
                  labelText: widget.zkas
                      ? 'ZKAS address'
                      : 'Kaspa address, name.kas or name.k',
                ),
              ),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.only(top: 10),
                  child: Text(
                    error!,
                    style: const TextStyle(color: Color(0xFFFF8A65)),
                  ),
                ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(buttonLabel('CANCEL')),
            ),
            FilledButton(
              onPressed: () async {
                try {
                  if (name.text.trim().isEmpty) {
                    throw StateError('Enter a contact name.');
                  }
                  final String resolved;
                  if (widget.zkas) {
                    final entered = address.text.trim();
                    if (!isZkasMainnetAddress(entered))
                      throw StateError('Enter a valid ZKAS Mainnet address.');
                    resolved = entered.toLowerCase();
                  } else {
                    resolved = await KaspaApi().resolveWalletInput(
                      address.text,
                    );
                  }
                  await _preferences.saveAddressBookEntry(
                    AddressBookEntry(
                      id:
                          existing?.id ??
                          'contact-${DateTime.now().microsecondsSinceEpoch}',
                      name: name.text.trim(),
                      address: NetworkSettings.storageAddress(resolved),
                    ),
                  );
                  if (context.mounted) Navigator.pop(context, true);
                } catch (value) {
                  setDialogState(
                    () => error = '$value'.replaceFirst('Bad state: ', ''),
                  );
                }
              },
              child: Text(buttonLabel('SAVE')),
            ),
          ],
        ),
      ),
    );
    name.dispose();
    address.dispose();
    if (saved == true) await _load();
  }

  Future<void> _myWallets() async {
    final native = widget.zkas
        ? <NativeWalletInfo>[]
        : await NativeSecurity().listWallets();
    final watch = widget.zkas
        ? <WatchWalletInfo>[]
        : await _preferences.getWatchWallets();
    final subwalletNames = widget.zkas
        ? <String, String>{}
        : await _preferences.getSubwalletNames();
    if (!mounted) return;
    final wallets = <({String name, String detail, String address})>[
      if (widget.zkasOwnAddress case final address?)
        (name: 'Active wallet', detail: 'ZKAS Mainnet', address: address),
      for (final wallet in native)
        for (final item in wallet.addresses)
          (
            name: item.address == wallet.address
                ? wallet.name
                : subwalletNames[item.address.toLowerCase()] ??
                      'Subwallet ${item.index}',
            detail: item.derivationPath,
            address: NetworkSettings.addressForNetwork(item.address),
          ),
      for (final wallet in watch)
        (
          name: wallet.name,
          detail: 'Watch wallet',
          address: NetworkSettings.addressForNetwork(wallet.address),
        ),
    ];
    final selected = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * .7,
          child: Column(
            children: [
              Text(
                displayLabel('MY WALLETS'),
                style: const TextStyle(
                  fontSize: 20,
                  fontWeight: FontWeight.w900,
                ),
              ),
              const SizedBox(height: 8),
              Expanded(
                child: wallets.isEmpty
                    ? const Center(child: Text('No wallets available.'))
                    : ListView.builder(
                        itemCount: wallets.length,
                        itemBuilder: (context, index) {
                          final wallet = wallets[index];
                          return ListTile(
                            leading: const Icon(
                              Icons.account_balance_wallet_outlined,
                            ),
                            title: Text(wallet.name),
                            subtitle: Text(
                              '${wallet.detail}\n${wallet.address}',
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                            ),
                            onTap: () => Navigator.pop(context, wallet.address),
                            trailing: IconButton(
                              tooltip: 'Copy address',
                              onPressed: () async {
                                await Clipboard.setData(
                                  ClipboardData(text: wallet.address),
                                );
                                if (context.mounted) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Address copied'),
                                    ),
                                  );
                                }
                              },
                              icon: const Icon(Icons.copy_rounded),
                            ),
                          );
                        },
                      ),
              ),
            ],
          ),
        ),
      ),
    );
    if (selected == null || !mounted) return;
    if (widget.selectAddress) {
      Navigator.pop(context, selected);
    } else {
      await Clipboard.setData(ClipboardData(text: selected));
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Wallet address copied')));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Address book')),
    floatingActionButton: Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        FloatingActionButton.extended(
          heroTag: 'my-wallets',
          onPressed: _myWallets,
          icon: const Icon(Icons.account_balance_wallet_outlined),
          label: Text(buttonLabel('MY WALLETS')),
        ),
        const SizedBox(width: 10),
        FloatingActionButton.extended(
          heroTag: 'add-contact',
          onPressed: _add,
          icon: const Icon(Icons.person_add_alt_1_rounded),
          label: Text(buttonLabel('ADD CONTACT')),
        ),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          ValueListenableBuilder<bool>(
            valueListenable: AppSettings.recipientAllowlist,
            builder: (context, enabled, _) => SwitchListTile(
              value: enabled,
              onChanged: AppSettings.setRecipientAllowlist,
              secondary: Icon(
                Icons.verified_user_outlined,
                color: KasVaultTheme.mint,
              ),
              title: const Text('Only allow saved recipients'),
              subtitle: Text(
                widget.zkas
                    ? 'Blocks ZKAS payments to addresses that are not in this address book.'
                    : 'Blocks KAS, token, NFT and KNS transfers to addresses '
                          'that are not in this address book.',
              ),
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: _entries.isEmpty
                ? const Center(
                    child: Text(
                      'No saved contacts.',
                      style: TextStyle(color: KasVaultTheme.muted),
                    ),
                  )
                : ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
                    itemCount: _entries.length,
                    itemBuilder: (context, index) {
                      final entry = _entries[index];
                      return Card(
                        child: ListTile(
                          onTap: widget.selectAddress
                              ? () => Navigator.pop(
                                  context,
                                  NetworkSettings.addressForNetwork(
                                    entry.address,
                                  ),
                                )
                              : null,
                          leading: const CircleAvatar(
                            child: Icon(Icons.person_outline_rounded),
                          ),
                          title: Text(entry.name),
                          subtitle: Text(
                            NetworkSettings.addressForNetwork(entry.address),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              IconButton(
                                tooltip: 'Edit contact',
                                onPressed: () => _edit(entry),
                                icon: const Icon(Icons.edit_outlined),
                              ),
                              IconButton(
                                tooltip: 'Delete contact',
                                onPressed: () async {
                                  await _preferences.removeAddressBookEntry(
                                    entry.id,
                                  );
                                  await _load();
                                },
                                icon: const Icon(Icons.delete_outline_rounded),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    ),
  );
}
