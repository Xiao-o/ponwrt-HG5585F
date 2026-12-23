#!/bin/sh
# USB 网络共享后端：根据 /etc/config/usbtether 生成 network/firewall 配置
# 用法: usbtether.sh boot | reload | hotplug <iface> <action>

USBT_IFACE="usbwan"
USB_NET_DRIVERS="rndis_host cdc_ether cdc_ncm huawei_cdc_ncm cdc_eem cdc_subset ipheth hso qmi_wwan cdc_mbim rtl8152 r8152 ax88179_178a aqc111 asix usbnet"

is_usb_driver() {
	case " $USB_NET_DRIVERS " in
		*" $1 "*) return 0 ;;
	esac
	return 1
}

iface_driver() {
	[ -L "/sys/class/net/$1/device/driver" ] || return 1
	basename "$(readlink -f "/sys/class/net/$1/device/driver")"
}

is_usb_iface() {
	drv=$(iface_driver "$1") || return 1
	is_usb_driver "$drv"
}

detect_usb_ifaces() {
	for p in /sys/class/net/*; do
		n="${p##*/}"
		is_usb_iface "$n" && echo "$n"
	done
}

zone_idx() {
	local i=0
	while uci -q get "firewall.@zone[$i]" >/dev/null 2>&1; do
		if [ "$(uci -q get "firewall.@zone[$i].name")" = "$1" ]; then
			echo "$i"
			return 0
		fi
		i=$((i + 1))
	done
	return 1
}

zone_del_net() {
	local net="$1" i=0
	while uci -q get "firewall.@zone[$i]" >/dev/null 2>&1; do
		uci -q del_list "firewall.@zone[$i].network=$net" >/dev/null 2>&1
		i=$((i + 1))
	done
}

zone_add_net() {
	local zname="$1" net="$2" idx
	idx=$(zone_idx "$zname") || return 1
	uci -q add_list "firewall.@zone[$idx].network=$net"
	[ "$zname" = "wan" ] && uci -q set "firewall.@zone[$idx].masq=1"
	return 0
}

br_idx() {
	local i=0
	while uci -q get "network.@device[$i]" >/dev/null 2>&1; do
		if [ "$(uci -q get "network.@device[$i].name")" = "br-lan" ]; then
			echo "$i"
			return 0
		fi
		i=$((i + 1))
	done
	return 1
}

br_port_add() {
	local dev="$1" idx
	idx=$(br_idx) || return 0
	uci -q del_list "network.@device[$idx].ports=$dev" >/dev/null 2>&1
	uci -q add_list "network.@device[$idx].ports=$dev"
}

br_clean_usb() {
	local idx p
	idx=$(br_idx) || return 0
	for p in $(uci -q get "network.@device[$idx].ports" 2>/dev/null); do
		if is_usb_iface "$p"; then
			uci -q del_list "network.@device[$idx].ports=$p" >/dev/null 2>&1
		fi
	done
}

apply_config() {
	local enabled device mode proto ipaddr netmask gateway dns metric dev=""

	enabled=$(uci -q get usbtether.settings.enabled)
	[ -n "$enabled" ] || enabled=0
	device=$(uci -q get usbtether.settings.device)
	[ -n "$device" ] || device=auto
	mode=$(uci -q get usbtether.settings.mode)
	[ -n "$mode" ] || mode=wan
	proto=$(uci -q get usbtether.settings.proto)
	[ -n "$proto" ] || proto=dhcp
	ipaddr=$(uci -q get usbtether.settings.ipaddr)
	netmask=$(uci -q get usbtether.settings.netmask)
	[ -n "$netmask" ] || netmask=255.255.255.0
	gateway=$(uci -q get usbtether.settings.gateway)
	dns=$(uci -q get usbtether.settings.dns)
	metric=$(uci -q get usbtether.settings.metric)
	[ -n "$metric" ] || metric=5
	[ "$proto" = "static" ] && [ -z "$ipaddr" ] && proto=dhcp

	if [ "$enabled" = "1" ]; then
		if [ "$device" = "auto" ] || [ -z "$device" ]; then
			dev=$(detect_usb_ifaces | head -n 1)
		elif is_usb_iface "$device"; then
			dev="$device"
		fi
	fi

	# 清理旧状态
	uci -q delete "network.$USBT_IFACE" >/dev/null 2>&1
	zone_del_net "$USBT_IFACE"
	br_clean_usb

	# 恢复 WiFi 回程 (wwan) 默认跃点数
	if uci -q get network.wwan >/dev/null 2>&1; then
		uci -q delete network.wwan.metric >/dev/null 2>&1
	fi

	if [ -n "$dev" ]; then
		if [ "$mode" = "lan" ]; then
			br_port_add "$dev"
		else
			uci -q set "network.$USBT_IFACE=interface"
			uci -q set "network.$USBT_IFACE.device=$dev"
			if [ "$proto" = "static" ]; then
				uci -q set "network.$USBT_IFACE.proto=static"
				uci -q set "network.$USBT_IFACE.ipaddr=$ipaddr"
				uci -q set "network.$USBT_IFACE.netmask=$netmask"
				[ -n "$gateway" ] && uci -q set "network.$USBT_IFACE.gateway=$gateway"
				[ -n "$dns" ] && uci -q set "network.$USBT_IFACE.dns=$dns"
			else
				uci -q set "network.$USBT_IFACE.proto=dhcp"
			fi
			uci -q set "network.$USBT_IFACE.metric=$metric"
			zone_add_net wan "$USBT_IFACE" || true
			# USB 优先于光猫 WiFi 回程 (wwan)
			if uci -q get network.wwan >/dev/null 2>&1; then
				uci -q set network.wwan.metric=20
			fi
		fi
	fi

	uci -q commit network
	uci -q commit firewall
}

reload_net() {
	apply_config
	ubus -S call network reload >/dev/null 2>&1 || /etc/init.d/network reload >/dev/null 2>&1
	sleep 1
	ubus -S call firewall reload >/dev/null 2>&1 || /etc/init.d/firewall reload >/dev/null 2>&1
}

case "$1" in
	boot)
		apply_config
		;;
	reload)
		reload_net
		;;
	hotplug)
		# $2=interface $3=action
		[ "$(uci -q get usbtether.settings.enabled)" = "1" ] || exit 0
		mode_dev=$(uci -q get usbtether.settings.device)
		[ -z "$mode_dev" ] || [ "$mode_dev" = "auto" ] || exit 0
		if [ "$3" != "remove" ]; then
			is_usb_iface "$2" || exit 0
			sleep 1
		fi
		reload_net
		;;
esac
