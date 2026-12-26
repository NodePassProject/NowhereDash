import { useState } from "react";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
} from "@heroui/react";
import { useTranslation } from "react-i18next";
import CertdSettings from "./certd-settings";

export default function NodeCertificatesButton({
  endpointId,
}: {
  endpointId: number;
}) {
  const [open, setOpen] = useState(false);
  const { i18n } = useTranslation();
  const title = i18n.language.startsWith("zh")
    ? "SSL 证书"
    : "SSL certificates";
  return (
    <>
      <Button variant="flat" onPress={() => setOpen(true)}>
        {title}
      </Button>
      <Modal
        isOpen={open}
        onOpenChange={setOpen}
        size="4xl"
        scrollBehavior="inside"
      >
        <ModalContent>
          <ModalHeader>{title}</ModalHeader>
          <ModalBody className="pb-6">
            {open && <CertdSettings endpointId={endpointId} />}
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
