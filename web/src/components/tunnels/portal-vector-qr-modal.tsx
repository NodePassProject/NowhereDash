import { Input } from "@heroui/react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import AnywhereImportModal from "@/components/ui/anywhere-import-modal";

interface PortalVectorQrModalProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  vectorUrl: string | null;
}

export default function PortalVectorQrModal({
  isOpen,
  onOpenChange,
  vectorUrl,
}: PortalVectorQrModalProps) {
  const [pin, setPin] = useState("");
  const { i18n } = useTranslation();
  const chinese = i18n.language.startsWith("zh");

  useEffect(() => {
    setPin("");
  }, [vectorUrl, isOpen]);
  const validPin = !pin || /^[0-9a-f]{64}$/.test(pin);
  const importUrl =
    validPin && vectorUrl ? `${vectorUrl}${pin ? `&pin=${pin}` : ""}` : "";

  return (
    <AnywhereImportModal
      bodyStart={
        <Input
          description={
            chinese
              ? "自签名证书须填写可信的 64 位十六进制指纹。留空时验证 CA 和主机名。"
              : "Self-signed certificates require a trusted 64-character hexadecimal fingerprint. Leave empty to verify the CA and hostname."
          }
          isInvalid={!validPin}
          label={
            chinese
              ? "证书 SHA-256 指纹（可选）"
              : "Certificate SHA-256 fingerprint (optional)"
          }
          value={pin}
          onValueChange={(value) => setPin(value.trim().toLowerCase())}
        />
      }
      importUrl={importUrl}
      isOpen={isOpen}
      kind="vector"
      onOpenChange={onOpenChange}
    />
  );
}
