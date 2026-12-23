import { Link, NavLink } from 'react-router-dom';
import { LuFlaskConical } from 'react-icons/lu';
export function LabBar() {
  return (
    <nav className="sp-lab" aria-label="Landing page previews">
      <span>
        <LuFlaskConical aria-hidden /> Lab
      </span>
      <NavLink to="/lab" end>
        Platform
      </NavLink>
      <NavLink to="/lab/motion">Motion</NavLink>
    </nav>
  );
}

export function Wordmark() {
  return (
    <Link className="sp-brand" to="/" aria-label="SPHERE home">
      <span />
      SPHERE
    </Link>
  );
}
