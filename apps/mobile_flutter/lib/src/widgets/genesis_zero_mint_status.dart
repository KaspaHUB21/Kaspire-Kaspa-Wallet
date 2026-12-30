import 'package:flutter/material.dart';

import '../services/genesis_zero_collection_source.dart';
import '../services/genesis_zero_mint_availability.dart';
import '../services/genesis_zero_mint_costs.dart';

class GenesisZeroMintStatus extends StatelessWidget {
  const GenesisZeroMintStatus({
    super.key,
    required this.collection,
    required this.availability,
    required this.current,
    this.onMint,
    this.onRetry,
    this.compact = false,
  });

  final GenesisZeroLaunchCandidate collection;
  final GenesisZeroMintAvailabilityReader availability;
  final bool Function() current;
  final ValueChanged<GenesisZeroMintTerms?>? onMint;
  final VoidCallback? onRetry;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final declared = GenesisZeroMintAvailability.forDeclaredPolicy(collection);
    if (declared != null) return _display(context, declared);
    return FutureBuilder<GenesisZeroMintAvailability>(
      future: availability.read(collection, current: current),
      builder: (context, snap) => _display(
        context,
        snap.connectionState == ConnectionState.done && snap.hasData
            ? snap.data!
            : const GenesisZeroMintAvailability(
                GenesisZeroMintState.checking,
                'Checking mint status…',
              ),
      ),
    );
  }

  Widget _display(BuildContext context, GenesisZeroMintAvailability data) {
    final colors = Theme.of(context).colorScheme;
    final description = Text(
      data.message,
      maxLines: compact ? 2 : null,
      overflow: compact ? TextOverflow.ellipsis : null,
      style: TextStyle(
        color: data.state == GenesisZeroMintState.open
            ? colors.primary
            : colors.onSurfaceVariant,
      ),
    );
    if (compact) return description;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        description,
        if (data.terms case final terms?)
          GenesisZeroMintTermsNote(terms: terms),
        if (data.state == GenesisZeroMintState.open && onMint != null)
          FilledButton.icon(
            onPressed: () => onMint!(data.terms),
            icon: const Icon(Icons.auto_awesome_outlined),
            label: const Text('Mint NFT · TN10'),
          ),
        if (data.state == GenesisZeroMintState.unavailable && onRetry != null)
          TextButton.icon(
            onPressed: onRetry,
            icon: const Icon(Icons.refresh),
            label: const Text('Recheck mint status'),
          ),
      ],
    );
  }
}

class GenesisZeroMintTermsNote extends StatelessWidget {
  const GenesisZeroMintTermsNote({super.key, required this.terms});
  final GenesisZeroMintTerms terms;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Mint subtotal: ${genesisZeroTkas(terms.subtotal)}',
          style: Theme.of(context).textTheme.titleSmall,
        ),
        Text('Creator price: ${genesisZeroTkas(terms.creator)}'),
        Text('Protocol fees: ${genesisZeroTkas(terms.protocol)}'),
        Text('Funding held in the NFT: ${genesisZeroTkas(terms.nftFunding)}'),
        const Text(
          'Before network fee and mint counter adjustment. The exact wallet debit is shown before approval.',
        ),
      ],
    ),
  );
}
