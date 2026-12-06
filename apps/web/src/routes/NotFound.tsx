import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../lib/useDocumentTitle';
import styles from './NotFound.module.css';

/** An address Hearth has no page for: say so, rather than show a blank screen. */
export function NotFound() {
  useDocumentTitle('Not found');
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>No page here</h1>
      <p className={styles.body}>
        This address isn’t part of Hearth. Try your <Link to="/recipes">recipes</Link>, the{' '}
        <Link to="/plan">plan</Link> or the <Link to="/shop">shopping list</Link>.
      </p>
    </section>
  );
}
