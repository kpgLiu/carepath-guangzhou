import type { IApi } from 'umi';

export default function configureDocument(api: IApi) {
  api.modifyHTML(($) => {
    $('html').attr('lang', 'zh-CN');
    $('meta[name="viewport"]').attr('content', 'width=device-width, initial-scale=1');
    return $;
  });
}
