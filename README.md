# mgu-apps

**[MGU Store](https://github.com/robertnisipeanu/mgu-store)** app repository (`chyiz/mgu-apps`) for BMW iDrive 7 (`MGU`) applications and services.

---

## Installing via MGU Store

### Option A: Wireless via GitHub (Recommended)

1. Make sure **[MGU Store](https://github.com/robertnisipeanu/mgu-store)** is installed on your head unit and the car has internet access (Wi-Fi hotspot, phone tethering, or USB/LTE uplink).
2. Open **MGU Store** on your iDrive screen and go to **Settings → Add source**.
3. Enter `chyiz/mgu-apps` and choose **Releases** as the channel.
4. Go to the **Store** tab (or tap **Settings → Check now**), select the app you want (**MGU LocalSend**, **Dashcam Sender**, **Picture Frame**, or **Cluster+**), and tap **Install**.

> [!NOTE]
> - **MGU LocalSend** and **Dashcam Sender** automatically install **MGU LocalSend Service** from this same `chyiz/mgu-apps` source.
> - **Picture Frame** works standalone with any USB drive; install **MGU LocalSend Service** from this source if you also want to send photos wirelessly from your phone.
> - **Cluster+** requires **`cluster-render` (`>= 0.4.0`)**, which is available in MGU Store's built-in `robertnisipeanu/idrive-apps` source. Install `cluster-render` first if you don't already have it.

### Option B: Offline USB Stick

1. Download the release files from this repository's [GitHub Releases](https://github.com/chyiz/mgu-apps/releases):
   - `catalog.json` and the app icon `.png` file(s) from the **`catalog`** release.
   - Each `<id>@<version>.tgz` package you want to install from its **`<id>@<version>`** release (for **MGU LocalSend** or **Dashcam Sender**, also include `mgu-localsend@<version>.tgz`).
2. Place those files onto a FAT32/exFAT USB stick inside a folder named `mgu-repo/mgu-apps/`.
3. Plug the USB stick into the car and install from **MGU Store → USB**.

---

## Included Apps & Services

| Component | Kind | Target | Description |
|---|---|---|---|
| [**MGU LocalSend**](https://github.com/chyiz/mgu-localsend) | App (`localsend`) | `ID7` | Two-way local Wi-Fi file sharing between your phone or laptop and BMW iDrive 7 over car Wi-Fi or Wireless CarPlay — receive files into private storage, browse/send USB drive files, and copy received files to USB. |
| [**MGU LocalSend Service**](https://github.com/chyiz/mgu-localsend) | Service (`mgu-localsend`) | `ID7`, `ID8` | On-demand LocalSend v2.2 wireless file transfer service shared by MGU LocalSend, Dashcam Sender, and other compatible iDrive apps. Starts only when needed and exits automatically when idle. |
| [**Dashcam Sender**](https://github.com/chyiz/idrive7-dashcam-sender) | App (`dashcam_sender`) | `ID7` | Browse BMW Drive Recorder clips with live camera previews, play videos full-screen on iDrive, send single or multiple recordings wirelessly to your phone (original `.ts` or lossless MP4), and clean up clips. |
| [**Picture Frame**](https://github.com/chyiz/idrive7-picture-frame) | App (`picture_frame`) | `ID7` | Turn your BMW iDrive 7 display into a full-screen digital picture frame — import photos from USB or wirelessly via LocalSend, pan & zoom per-photo crops for the widescreen display, customize slideshow order and timing, and launch straight into your gallery from an iDrive shortcut. |
| [**Cluster+**](https://github.com/chyiz/idrive7-cluster-plus) | App (`cluster_metrics`) | `ID7` (`cluster-render >= 0.4.0`) | A **Stock+** instrument cluster & windshield HUD overlay that keeps BMW's native gauges while adding real-time efficiency, power/charging speed, active gear (`1–8`), hydraulic brake gauge, Oil/Coolant temps, HV battery `%`, right-wing Media/Trip/TPMS/Charging widgets, and HUD navigation. *(Work in progress)* |

---

<details>
<summary><strong>For Maintainers &amp; Offline Source Builds</strong></summary>

Clone with nested submodules and build the offline Store catalog into `dist/`:

```sh
git clone --recurse-submodules https://github.com/chyiz/mgu-apps.git mgu-apps
cd mgu-apps
node release/build_catalog.js
```

Use the **Release Component** GitHub Actions workflow (`release-component.yml`) to bump, test, package, and publish individual components (`cluster_metrics`, `mgu-localsend`, `localsend`, `dashcam_sender`, `picture_frame`) under per-app `<id>@<version>` tags while merging only the released entry into the rolling `catalog` release.

</details>

---

## License

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE). Referenced submodules and external dependencies retain their own licenses.
