package agent

import (
	"NowhereDash/internal/models"
	"net"
	"sort"
)

func reportedHost(configured string, addresses []net.IP) string {
	if models.ValidAdvertisedHost(configured) {
		return configured
	}
	var public4, public6, private []string
	for _, ip := range addresses {
		if !models.ValidAdvertisedHost(ip.String()) {
			continue
		}
		if ip.IsPrivate() {
			private = append(private, ip.String())
		} else if ip.To4() != nil {
			public4 = append(public4, ip.String())
		} else {
			public6 = append(public6, ip.String())
		}
	}
	for _, list := range [][]string{public4, public6, private} {
		sort.Strings(list)
		if len(list) > 0 {
			return list[0]
		}
	}
	return ""
}

// Explicit installer discovery covers NAT. Otherwise report an actual interface
// address; never advertise loopback or the synthetic management transport host.
func ReportedHost(c Config) string {
	interfaces, _ := net.Interfaces()
	var ips []net.IP
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addresses, _ := iface.Addrs()
		for _, address := range addresses {
			if ip, _, err := net.ParseCIDR(address.String()); err == nil {
				ips = append(ips, ip)
			}
		}
	}
	return reportedHost(c.PublicHost, ips)
}
