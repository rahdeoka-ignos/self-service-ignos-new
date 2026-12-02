// Public half of the Pocip license signing key (ECDSA P-256). Kiosks can only CHECK licenses
// with it; issuing one needs the private key, which lives only on the notification server
// (ignos-notify, POCIP_LICENSE_PRIVATE_KEY) and in the seller's ~/.pocip/license-private.pem.
// Replacing this key invalidates every license issued with the old private key.
export const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEc29uDRS45BU/lHwo9VqLB0OaPDA0
vFnd9gWrF+gwjIA4TB16Z7eYyr+zJjJ6ZDVrKwU4p5CoyZ5/EQw+zoQDow==
-----END PUBLIC KEY-----
`;
