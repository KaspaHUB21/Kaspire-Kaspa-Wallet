import { Icon } from '../components/icon';
import { Button, Card } from '../components/ui';

export default function DappBrowser({ onAgora, onSwaps }: {
  onAgora: () => void;
  onSwaps: () => void;
}) {
  return <Card className="pairing-intro">
    <Icon kind="browser"/>
    <h2>dApp Browser is Android only</h2>
    <p>Because of iOS web app limitations, the Kaspire dApp Browser is only available in the Android app.</p>
    <p>On iOS, open KaspaCom and Kaspire Agora directly in K-Agora, or use Swaps to access all KCC20 DEXes supported by Kaspire.</p>
    <div className="actions">
      <Button className="secondary" onClick={onAgora}>Open K-Agora</Button>
      <Button className="secondary" onClick={onSwaps}>Open Swaps</Button>
    </div>
  </Card>;
}
