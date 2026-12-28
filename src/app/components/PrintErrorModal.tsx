import { useEffect, useState } from "react";
import { AdminConfirmModal } from "./AdminConfirmModal";
import { printNoticeClosed } from "../../utils/api";

export function PrintErrorModal() {
  const [{ message, title }, setNotice] = useState<{ message: string; title?: string }>({ message: "" });
  useEffect(() => {
    const receive = (event: Event) => setNotice((event as CustomEvent<{ message: string; title?: string }>).detail);
    window.addEventListener("ignos-print-error", receive);
    return () => window.removeEventListener("ignos-print-error", receive);
  }, []);
  const close = () => {
    setNotice({ message: "" });
    printNoticeClosed(); // a waiting arrangement screen goes on
  };
  return <AdminConfirmModal isOpen={!!message} onClose={close}
    title={title ?? "Cetakan belum berhasil dikirim"} description={message} singleButton variant="warning" />;
}
