import { BookOpen, X } from 'lucide-react';

const TERMS = [
  {
    term: '40ft Container (FEU)',
    plain: 'One standard 40-foot ocean shipping container (“Forty-foot Equivalent Unit”). All ship space and pricing here are per 40ft container.',
  },
  {
    term: 'Carrier Roll Notice',
    plain: 'An unplanned email from an ocean carrier cutting our confirmed space on a departing ship (e.g., from 12 containers down to 7) due to port congestion or vessel faults.',
  },
  {
    term: 'Port Pickup (Drayage) + Highway Trucking (Linehaul)',
    plain: 'After a container lands at Los Angeles ($750), Savannah ($550), or NY/NJ ($650), a local truck pulls it from the port and drives it inland at $2.10 per highway mile.',
  },
  {
    term: 'Spot Charter',
    plain: 'Expensive last-minute space on a third-party ship ($8,400+ per container vs. $5,200–$5,600 on our pre-negotiated contract sailings).',
  },
  {
    term: 'Economic Watershed',
    plain: 'The geographic dividing line across the U.S. separating cities cheapest to serve via West Coast (LA/LB) vs. East Coast (Savannah or NY/NJ) for the next available container.',
  },
  {
    term: 'The Blindspot of Pure Math',
    plain: 'Our deterministic optimizer (HiGHS MILP) maximizes near-term net profit, so it rolls Midwest Apparel late because their contract has a $0 written penalty. AIP Logic reads the Account Executive’s note in the Ontology and catches their $4.2M annual RFP renewal closing Friday.',
  },
  {
    term: 'Governed Write-Back & Revision Lock',
    plain: 'Every commit atomically updates orders, ship capacities, and an immutable Audit Log in Palantir Foundry while checking OperationalState.revision to block stale or duplicate edits.',
  },
];

export function GlossaryModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="af-modal-backdrop" onClick={onClose}>
      <div
        className="cf-audit-modal cf-glossary-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Plain-English Freight & System Guide"
        onClick={e => e.stopPropagation()}
      >
        <header>
          <div>
            <span className="cf-eyebrow">OUTSIDER’S GUIDE TO COST FRONTIER OS</span>
            <h2>
              <BookOpen size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Plain-English Freight &amp; System Glossary
            </h2>
          </div>
          <button type="button" className="af-icon-button" onClick={onClose} aria-label="Close glossary">
            <X size={18} />
          </button>
        </header>
        <div className="cf-modal-body">
          <div className="cf-glossary-list">
            {TERMS.map(item => (
              <div key={item.term} className="cf-glossary-item">
                <strong>{item.term}</strong>
                <p>{item.plain}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
