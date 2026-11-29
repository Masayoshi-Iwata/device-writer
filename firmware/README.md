# ファームウェアの対応ソースとライセンス

## キーボード出力

配布版は 0.29.11-angle15.1 です。製品用ソースには、この版の clover_joy が含まれています。

- [配布UF2](qmk-latest.uf2)
- [製品用ソース](clover-qmk-source.tar.gz)
- [QMK本体と依存ソースを固定したコミット](https://github.com/qmk/qmk_firmware/tree/7098252252ad17e14118d06da14d7fe62d807f83)
- [配布ファームウェアのGPLv3](LICENSE.GPL-3.0.txt)・[QMK本体のGPLv2](LICENSE.QMK.txt)

QMKのビルド環境を用意し、本体とサブモジュールを固定された版で取得します。展開時はアーカイブのパスをダウンロード先に置き換えてください。 [QMKのビルド環境](https://docs.qmk.fm/newbs_getting_started)

~~~sh
git clone https://github.com/qmk/qmk_firmware.git
cd qmk_firmware
git checkout 7098252252ad17e14118d06da14d7fe62d807f83
git submodule update --init --recursive
mkdir -p keyboards/iwata_works
tar -xzf /path/to/clover-qmk-source.tar.gz -C keyboards/iwata_works
qmk compile -kb iwata_works/clover_joy -km via
~~~

## コントローラー出力

配布版は 0.7.12-clover-angle.8 です。製品用ソースにはパッチ、ボード定義とビルド手順が含まれています。

- [配布UF2](gp2040-latest.uf2)
- [製品用ソース](clover-gp2040-source.tar.gz)
- [GP2040-CE本体の固定コミット](https://github.com/OpenStickCommunity/GP2040-CE/tree/0014e4ae2a312332e2582f6708dcc7d6bec5de8c)
- [MITライセンス](LICENSE.GP2040-CE.txt)・[依存ソフトウェアのライセンス](THIRD_PARTY_NOTICES.txt)
