import { motion } from 'framer-motion';
import { useAuthConfig } from '../contexts/authConfig';
import { fadeUp } from './auth-layout';
import GoogleLoginButton from './google-login-button';
import UvusLoginButton from './uvus-login-button';

export default function ExternalSignIn() {
  const { providers } = useAuthConfig();
  if (!providers?.us && !providers?.google) return null;

  return (
    <>
      {providers.us && <UvusLoginButton />}
      {providers.google && <GoogleLoginButton />}

      <motion.div variants={fadeUp} className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-tp-input-border" />
        <span className="text-xs text-tp-muted">or</span>
        <div className="h-px flex-1 bg-tp-input-border" />
      </motion.div>
    </>
  );
}
