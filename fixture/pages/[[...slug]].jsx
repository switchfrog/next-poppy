export default function CatchAll() {
  return <main>Catch-all HTML</main>;
}

export function getStaticPaths() {
  return { paths: [], fallback: "blocking" };
}

export function getStaticProps() {
  return { props: {}, revalidate: 60 };
}
