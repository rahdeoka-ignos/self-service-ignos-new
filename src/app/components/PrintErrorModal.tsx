import { useEffect, useState } from "react";
import { AdminConfirmModal } from "./AdminConfirmModal";
import { printNoticeClosed } from "../../utils/api";

export function PrintErrorModal() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    const receive = (event: Event) => setMessage((event as CustomEvent<string>).detail);
    window.addEventListener("ignos-print-error", receive);
    return () => window.removeEventListener("ignos-print-error", receive);
  }, []);
  const close = () => {
    setMessage("");
    printNoticeClosed(); // a waiting arrangement screen goes on
  };
  return <AdminConfirmModal isOpen={!!message} onClose={close}
    title="Cetakan belum berhasil dikirim" description={message} singleButton variant="warning" />;
}
