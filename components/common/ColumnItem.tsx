import { View, type ViewProps } from "react-native";

type ColumnItemProps = ViewProps & {
  children: React.ReactNode;
  index: number;
  numColumns: number;
};

export const ColumnItem = ({
  children,
  index,
  numColumns,
  ...rest
}: ColumnItemProps) => {
  return (
    <View className='flex flex-col mb-2 p-4' style={{ width: "33.3%" }}>
      <View
        className={`
        `}
        {...rest}
      >
        {children}
      </View>
    </View>
  );
};
